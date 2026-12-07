import { Clock, Data, Duration, Effect } from 'effect'
import { HttpBody } from 'effect/http'
import type { Database, DatabaseError } from '../../db/index'
import { HttpClient } from '../http-client'
import { generateOAuthState } from './pkce'

export const DEFAULT_OAUTH_STATE_TTL_MS = 10 * 60 * 1000
export const DEFAULT_TOKEN_SAFETY_MARGIN_MS = 30 * 1000
const DEFAULT_REFRESH_TIMEOUT: Duration.Input = '30 seconds'
const DEFAULT_REVOKE_TIMEOUT: Duration.Input = '5 seconds'

/** The OAuth state is unknown, already used, or expired: the authorization has to start over. */
export class UpstreamOAuthStateInvalid extends Data.TaggedError('UpstreamOAuthStateInvalid')<{
  readonly message: string
}> {}

/**
 * The OAuth state was issued to another DXRating user than the one completing it (`signedIn: true`), or nobody is
 * signed in (`signedIn: false`). The state is consumed either way and no token is saved.
 */
export class UpstreamOAuthStateMismatch extends Data.TaggedError('UpstreamOAuthStateMismatch')<{
  readonly message: string
  readonly signedIn: boolean
}> {}

export type UpstreamOAuthErrorReason =
  | 'not_configured'
  | 'not_connected'
  | 'connection_expired'
  | 'rate_limited'
  | 'invalid_response'
  | 'upstream_error'

export class UpstreamOAuthError extends Data.TaggedError('UpstreamOAuthError')<{
  readonly provider: string
  readonly message: string
  readonly reason?: UpstreamOAuthErrorReason
  readonly status?: number
  readonly retryAfter?: number
  readonly cause?: unknown
}> {}

export interface StoredOAuthStateRow {
  readonly state: string
  readonly user_id: string
  readonly created_at: Date
}

export interface UpstreamOAuthStateStore<StateRow extends StoredOAuthStateRow> {
  readonly deleteExpired: (database: typeof Database.Service, cutoff: Date) => Effect.Effect<void, DatabaseError>
  readonly consumeByState: (
    database: typeof Database.Service,
    state: string,
  ) => Effect.Effect<StateRow | undefined, DatabaseError>
}

export interface StoredOAuthTokenRow {
  readonly user_id: string
  readonly access_token: string
  readonly refresh_token: string
  readonly expires_at: Date
  readonly scope: string
}

export interface RefreshedOAuthTokens {
  readonly accessToken: string
  readonly refreshToken?: string | null
  readonly expiresInSeconds: number
  readonly scope?: string | null
}

export interface UpstreamOAuthTokenStore<TokenRow extends StoredOAuthTokenRow> {
  readonly findByUserId: (
    database: typeof Database.Service,
    userId: string,
  ) => Effect.Effect<TokenRow | undefined, DatabaseError>
  readonly lockByUserId: (
    database: typeof Database.Service,
    userId: string,
  ) => Effect.Effect<TokenRow | undefined, DatabaseError>
  readonly updateTokens: (
    database: typeof Database.Service,
    userId: string,
    tokens: {
      readonly access_token: string
      readonly refresh_token: string
      readonly expires_at: Date
      readonly scope: string
      readonly updated_at: Date
    },
  ) => Effect.Effect<void, DatabaseError>
  readonly deleteByUserId: (database: typeof Database.Service, userId: string) => Effect.Effect<void, DatabaseError>
}

/**
 * Deletes expired OAuth states and persists a newly generated single-use `state` via `insert`.
 */
export function createOAuthState<StateRow extends StoredOAuthStateRow>(
  database: typeof Database.Service,
  store: Pick<UpstreamOAuthStateStore<StateRow>, 'deleteExpired'>,
  insert: (state: string) => Effect.Effect<void, DatabaseError>,
  options: { ttlMs?: number } = {},
): Effect.Effect<string, DatabaseError> {
  const ttlMs = options.ttlMs ?? DEFAULT_OAUTH_STATE_TTL_MS
  return Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    yield* store.deleteExpired(database, new Date(now - ttlMs))
    const state = yield* Effect.sync(() => generateOAuthState())
    yield* insert(state)
    return state
  })
}

/**
 * Atomically consumes an OAuth state (`DELETE ... RETURNING *`) and checks TTL and owning viewer.
 * Always consumes the state before checking the viewer so a leaked state cannot be replayed.
 */
export function consumeOAuthState<StateRow extends StoredOAuthStateRow>(
  database: typeof Database.Service,
  store: Pick<UpstreamOAuthStateStore<StateRow>, 'consumeByState'>,
  {
    provider,
    viewerId,
    state,
    ttlMs = DEFAULT_OAUTH_STATE_TTL_MS,
  }: {
    provider: string
    viewerId: string | undefined
    state: string
    ttlMs?: number
  },
): Effect.Effect<StateRow, DatabaseError | UpstreamOAuthStateInvalid | UpstreamOAuthStateMismatch> {
  return Effect.gen(function* () {
    const row = yield* store.consumeByState(database, state)
    if (!row) {
      return yield* new UpstreamOAuthStateInvalid({ message: 'Invalid or expired OAuth state' })
    }
    const now = yield* Clock.currentTimeMillis
    if (now - row.created_at.getTime() > ttlMs) {
      return yield* new UpstreamOAuthStateInvalid({ message: 'OAuth state expired' })
    }
    if (viewerId === undefined) {
      return yield* new UpstreamOAuthStateMismatch({
        message: `Sign in to finish connecting ${provider}`,
        signedIn: false,
      })
    }
    if (viewerId !== row.user_id) {
      return yield* new UpstreamOAuthStateMismatch({
        message: `This ${provider} authorization was started by another account`,
        signedIn: true,
      })
    }
    return row
  })
}

/**
 * Returns a valid access token for `userId`, refreshing it under a `FOR UPDATE` row lock when within
 * `safetyMarginMs` of expiry.
 *
 * Designed for single-use rotating refresh tokens:
 * - Runs uninterruptibly inside a database transaction that locks the user's token row `FOR UPDATE`.
 * - Re-checks `expires_at - safetyMargin >= now` after acquiring the lock, so concurrent fibers serialized on the
 *   lock immediately reuse the freshly rotated `access_token` without hitting upstream a second time.
 * - On upstream `connection_expired` (e.g. 4xx `invalid_grant`), deletes the dead token row inside the committed
 *   transaction and fails with `reason: 'connection_expired'`. Transient errors (5xx / 429 / timeout) roll back and
 *   preserve the existing tokens.
 */
export function getValidAccessTokenWithRotation<TokenRow extends StoredOAuthTokenRow, R>(
  database: typeof Database.Service,
  store: UpstreamOAuthTokenStore<TokenRow>,
  {
    provider,
    userId,
    safetyMarginMs = DEFAULT_TOKEN_SAFETY_MARGIN_MS,
    refreshTimeout = DEFAULT_REFRESH_TIMEOUT,
    refreshUpstream,
  }: {
    provider: string
    userId: string
    safetyMarginMs?: number
    refreshTimeout?: Duration.Input
    refreshUpstream: (refreshToken: string) => Effect.Effect<RefreshedOAuthTokens, UpstreamOAuthError, R>
  },
): Effect.Effect<string, DatabaseError | UpstreamOAuthError, R> {
  return Effect.gen(function* () {
    const current = yield* store.findByUserId(database, userId)
    if (!current) {
      return yield* new UpstreamOAuthError({
        provider,
        message: `No ${provider} connection found. Please authorize first.`,
        reason: 'not_connected',
      })
    }
    const initialNow = yield* Clock.currentTimeMillis
    if (current.expires_at.getTime() - safetyMarginMs >= initialNow) {
      return current.access_token
    }

    const outcome = yield* Effect.uninterruptible(
      database.transaction(() =>
        Effect.gen(function* () {
          const locked = yield* store.lockByUserId(database, userId)
          if (!locked) {
            return {
              kind: 'error' as const,
              error: new UpstreamOAuthError({
                provider,
                message: `No ${provider} connection found. Please authorize first.`,
                reason: 'not_connected',
              }),
            }
          }

          // Re-check expiry after acquiring FOR UPDATE: a concurrent fiber may have refreshed it while we waited.
          const lockedNow = yield* Clock.currentTimeMillis
          if (locked.expires_at.getTime() - safetyMarginMs >= lockedNow) {
            return { kind: 'ok' as const, accessToken: locked.access_token }
          }

          if (!locked.refresh_token) {
            yield* store.deleteByUserId(database, userId)
            return {
              kind: 'error' as const,
              error: new UpstreamOAuthError({
                provider,
                message: `${provider} connection expired. Please reconnect your account.`,
                reason: 'connection_expired',
              }),
            }
          }

          const refreshResult = yield* refreshUpstream(locked.refresh_token).pipe(
            Effect.scoped,
            Effect.timeoutOrElse({
              duration: refreshTimeout,
              orElse: () =>
                Effect.fail(
                  new UpstreamOAuthError({
                    provider,
                    message: `${provider} token refresh timed out`,
                    reason: 'upstream_error',
                  }),
                ),
            }),
            Effect.map((tokens) => ({ ok: true as const, tokens })),
            Effect.catch((error) => {
              if (error instanceof UpstreamOAuthError && error.reason === 'connection_expired') {
                return Effect.succeed({ ok: false as const, error })
              }
              return Effect.fail(error)
            }),
          )

          if (!refreshResult.ok) {
            yield* store.deleteByUserId(database, userId)
            return { kind: 'error' as const, error: refreshResult.error }
          }

          const updatedAt = new Date(yield* Clock.currentTimeMillis)
          const { tokens } = refreshResult
          yield* store.updateTokens(database, userId, {
            access_token: tokens.accessToken,
            refresh_token: tokens.refreshToken ?? locked.refresh_token,
            expires_at: new Date(updatedAt.getTime() + tokens.expiresInSeconds * 1000),
            scope: tokens.scope ?? locked.scope,
            updated_at: updatedAt,
          })
          return { kind: 'ok' as const, accessToken: tokens.accessToken }
        }),
      ),
    )

    if (outcome.kind === 'error') {
      return yield* outcome.error
    }
    return outcome.accessToken
  })
}

/**
 * Best-effort upstream OAuth token revocation for disconnect and account deletion flows.
 * Never fails the caller; logs a warning if upstream rejects or times out.
 */
export function revokeTokenBestEffort({
  provider,
  url,
  token,
  headers,
  extraParams,
  timeout = DEFAULT_REVOKE_TIMEOUT,
}: {
  provider: string
  url: string
  token: string
  headers?: Record<string, string>
  extraParams?: Record<string, string>
  timeout?: Duration.Input
}): Effect.Effect<void, never, HttpClient> {
  if (!token) return Effect.void
  return Effect.gen(function* () {
    const http = yield* HttpClient
    const body = new URLSearchParams({ token, ...extraParams }).toString()
    const response = yield* http.post(url, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        ...headers,
      },
      body: HttpBody.text(body, 'application/x-www-form-urlencoded'),
    })
    // Consume the body so the underlying connection can be reused.
    yield* response.text
    if (response.status < 200 || response.status >= 300) {
      console.warn(`${provider} token revocation returned status ${response.status}`)
    }
  }).pipe(
    Effect.scoped,
    Effect.timeout(timeout),
    Effect.catch((error) => {
      console.warn(`${provider} token revocation failed (best effort)`, error)
      return Effect.void
    }),
    Effect.catchDefect((defect) => {
      console.warn(`${provider} token revocation failed with defect (best effort)`, defect)
      return Effect.void
    }),
  )
}