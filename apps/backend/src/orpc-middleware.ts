import { ORPCError, os, type ORPCErrorConstructorMap, type ProcedureHandlerOptions } from '@orpc/server'
import { handlerGen } from '@orpc/experimental-effect'
import { Effect } from 'effect'
import type { SessionViewer } from './proofs/viewer-is'
import type { ApiContext } from './router'
import { FeatureFlags, type FeatureFlag } from './services/feature-flags'
import { createConcurrencyLimiter, type ConcurrencyLimiter, type KeyedRateLimit } from './services/rate-limit'
import { CLOUD_SAVE_EXPECTED_USER_HEADER } from '@gekichumai/api-contract'
import { getOpenAPIMeta } from '@orpc/openapi'

export type SessionUser = NonNullable<ApiContext['user']>
export type SessionApiContext = ApiContext & { user: SessionUser }

/**
 * Rejects requests without a session with 401 and narrows `context.user`. A route refuses a signed-out caller only with
 * this or `requireViewer`: an error of the handler's own that oRPC does not know is answered 500 (#819).
 */
export const requireSession = os.$context<ApiContext>().middleware(({ context, next }) => {
  const user = context.user
  if (!user) throw new ORPCError('UNAUTHORIZED')
  return next({ context: { user } })
})

/** `requireSession` for a route that needs the proved viewer (`withViewer`): narrows `context.viewer`. */
export const requireViewer = os.$context<ApiContext>().middleware(({ context, next }) => {
  const viewer: SessionViewer | undefined = context.viewer
  // Not the default "Unauthorized": webs before this change read "authorize" in an LXNS error as a lost LXNS connection
  if (!viewer) throw new ORPCError('UNAUTHORIZED', { message: 'Not signed in' })
  return next({ context: { viewer } })
})

// The guard runs as an Effect handler (application services, request
// supervision and spans) and settles before the rest of the chain starts, so
// the chain's own failures reach oRPC untouched.
const featureGuard = (flag: FeatureFlag) =>
  handlerGen(function* ({
    context,
  }: ProcedureHandlerOptions<SessionApiContext, unknown, ORPCErrorConstructorMap<Record<never, never>>>) {
    const featureFlags = yield* FeatureFlags
    if (!(yield* featureFlags.isEnabled(flag, context.user.id))) {
      return yield* Effect.fail(new ORPCError('NOT_FOUND'))
    }
  })

/**
 * Answers 404 NOT_FOUND while `flag` is off for the signed-in user, so a
 * disabled feature looks like a route that does not exist. Use after
 * `requireSession`.
 */
export const requireFeature = (flag: FeatureFlag) => {
  const guard = featureGuard(flag)
  return os.$context<SessionApiContext>().middleware(async (options, input) => {
    await guard({ ...options, input }, input)
    return options.next()
  })
}
/**
 * Rate limits the signed-in user (design §11.4): 429 TOO_MANY_REQUESTS with `{ retryAfterSeconds }` and a
 * `Retry-After` header once `limit` is exhausted. `cost` counts a request as several units (e.g. the mutations of a
 * batch). Use after `requireSession` and `requireFeature`, so a disabled feature stays a 404.
 *
 * The budget counts served requests: when the rest of the chain answers TOO_MANY_REQUESTS itself (busy: too many
 * writes in flight, the save locked past the lock timeout) or CONFLICT `IMPORT_IN_PROGRESS` (an import of the source
 * is already running), the request did no work and its units are given back, so a client following `Retry-After: 1`
 * or polling a running import does not use up a daily budget. A handler that answers without doing work (an
 * idempotent replay) gives them back itself with `context.refundRateLimit()`.
 */
export const rateLimit = <TInput = unknown>(limit: KeyedRateLimit, cost?: (input: TInput) => number) =>
  os.$context<SessionApiContext>().middleware(async ({ context, next }, input: TInput) => {
    const units = cost ? cost(input) : 1
    const takenAt = Date.now()
    const retryAfterSeconds = limit.take(context.user.id, units, takenAt)
    if (retryAfterSeconds > 0) {
      context.resHeaders?.set('Retry-After', String(retryAfterSeconds))
      throw new ORPCError('TOO_MANY_REQUESTS', {
        message: `Too many requests. Retry in ${retryAfterSeconds} seconds.`,
        data: { retryAfterSeconds },
      })
    }
    let refunded = false
    const refundRateLimit = () => {
      if (refunded) return
      refunded = true
      limit.refund(context.user.id, units, takenAt)
    }
    try {
      return await next({ context: { refundRateLimit } })
    } catch (error) {
      if (error instanceof ORPCError && isNoWorkError(error)) refundRateLimit()
      throw error
    }
  })
/** Answers that mean the request did no work: busy (429), or an import of the source already running (409) */
const isNoWorkError = (error: ORPCError<string, unknown>) =>
  error.code === 'TOO_MANY_REQUESTS' ||
  (error.code === 'CONFLICT' && (error.data as { reason?: unknown } | undefined)?.reason === 'IMPORT_IN_PROGRESS')

const RETRY_AFTER_BUSY_SECONDS = 1

/**
 * Lets each signed-in user run at most `limit` requests through the routes that use it at a time: one more answers
 * 429 TOO_MANY_REQUESTS (`Retry-After: 1`) instead of queueing on a database connection. Also sets `Retry-After` on
 * any TOO_MANY_REQUESTS the procedure itself fails with (`{ retryAfterSeconds }`). Use after `rateLimit`.
 */
export const writeConcurrency = (limit: number, sharedLimiter?: ConcurrencyLimiter) => {
  const limiter = sharedLimiter ?? createConcurrencyLimiter(limit)
  return os.$context<SessionApiContext>().middleware(async ({ context, next }) => {
    const release = limiter.tryAcquire(context.user.id)
    if (!release) {
      context.resHeaders?.set('Retry-After', String(RETRY_AFTER_BUSY_SECONDS))
      throw new ORPCError('TOO_MANY_REQUESTS', {
        message: `Too many requests. Retry in ${RETRY_AFTER_BUSY_SECONDS} seconds.`,
        data: { retryAfterSeconds: RETRY_AFTER_BUSY_SECONDS },
      })
    }
    try {
      return await next()
    } catch (error) {
      if (error instanceof ORPCError && error.code === 'TOO_MANY_REQUESTS') {
        const seconds = (error.data as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds
        if (typeof seconds === 'number') context.resHeaders?.set('Retry-After', String(seconds))
      }
      throw error
    } finally {
      release()
    }
  })
}
/**
 * Binds a cloud save request to the account it was started for (§10): the web names that account in
 * `X-DXRating-Expected-User`, and a session that is another account now (signed in from another tab while the request
 * was on its way) is answered 409 CONFLICT `{ reason: 'ACCOUNT_MISMATCH' }` before anything is read or written.
 * The route's method in the contract decides: a write (any method but GET) without the header is answered 400, so no
 * write can skip the binding; a read checks it when sent. Use after `requireSession` and `requireFeature`, so a
 * disabled feature stays a 404.
 */
export const requireExpectedUser = os.$context<SessionApiContext>().middleware(({ context, procedure, next }) => {
  const expected = context.reqHeaders?.get(CLOUD_SAVE_EXPECTED_USER_HEADER) ?? null
  const failure = expectedUserFailure(expected, context.user.id, getOpenAPIMeta(procedure)?.method !== 'GET')
  if (failure) throw failure
  return next()
})

/**
 * {@link requireExpectedUser} for a write that may still come without the header (a route of `UNBOUND_WRITES` in
 * `src/test/private-route-binding.test.ts`, with its reason): a header that names another account is still answered
 * 409 `ACCOUNT_MISMATCH`.
 */
export const checkExpectedUserWhenSent = os.$context<SessionApiContext>().middleware(({ context, next }) => {
  const expected = context.reqHeaders?.get(CLOUD_SAVE_EXPECTED_USER_HEADER) ?? null
  const failure = expectedUserFailure(expected, context.user.id, false)
  if (failure) throw failure
  return next()
})

/** The error for a request bound to `expected` (the header, `null` when absent) with the session `userId` */
export function expectedUserFailure(
  expected: string | null,
  userId: string,
  required: boolean,
): ORPCError<string, unknown> | null {
  if (expected === null || expected === '') {
    return required ? new ORPCError('BAD_REQUEST', { message: `${CLOUD_SAVE_EXPECTED_USER_HEADER} is required` }) : null
  }
  if (expected !== userId) {
    return new ORPCError('CONFLICT', {
      message: 'The session belongs to another account',
      data: { reason: 'ACCOUNT_MISMATCH' },
    })
  }
  return null
}