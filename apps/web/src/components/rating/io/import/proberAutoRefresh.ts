import { ORPCError } from '@orpc/client'
import { z } from 'zod'
import { ImportAlreadyRunningError, ServerImportFailedError } from '@/models/scores/cloudImports'
import { persisted } from '@/utils/persisted'
import {
  decideNetAutoImport,
  fingerprintText,
  type NetAutoImportDecision,
  type NetSyncFailure,
  netSyncStateSchema,
  recordNetSyncFailure,
} from './netAutoImportPolicy'

// The CN probers' refresh on page open (gekichumai/meta#99, plan item 7). A visitor who has imported from
// Diving-Fish or LXNS gets those records again when they open the site, at most once every 6 hours per source.
//
// - Opt-in: only after an import from that source succeeded, for the same account (the same Diving-Fish username or
//   QQ number; the same DXRating user for LXNS). Typing another username, signing in as someone else or disconnecting
//   LXNS stops it until the next import the visitor starts.
// - No new credential: Diving-Fish is queried with the profile the import dialog already keeps (a public B50), and
//   LXNS through the connection the server already holds for the signed-in user.
// - Failures go through maimai NET's policy (`netAutoImportPolicy`, dxrating#726): the source refusing the account
//   (Diving-Fish: no such player, or their privacy setting; LXNS: the connection is gone) pauses the refresh until an
//   import succeeds; anything else backs off from an hour, doubling, to a day. A success clears it.

export type ProberSource = 'diving-fish' | 'lxns' | 'maishift' | 'kamaitachi'

/** At most one automatic refresh per source in this time */
export const PROBER_REFRESH_INTERVAL = 6 * 60 * 60 * 1000

const proberRefreshStateSchema = z.object({
  /** `proberAccount` of the account the last successful import used */
  account: z.string(),
  /** Epoch milliseconds */
  lastSuccess: z.number(),
  /** The automatic refresh's failures since then (`netAutoImportPolicy`) */
  failures: netSyncStateSchema.nullable(),
})

export type ProberRefreshState = z.infer<typeof proberRefreshStateSchema>

/** What the browser remembers per source; losing it only stops the refresh until the visitor imports again */
export const proberRefreshStates = {
  'diving-fish': persisted('prober-refresh-diving-fish', proberRefreshStateSchema, null),
  lxns: persisted('prober-refresh-lxns', proberRefreshStateSchema, null),
  maishift: persisted('prober-refresh-maishift', proberRefreshStateSchema, null),
  kamaitachi: persisted('prober-refresh-kamaitachi', proberRefreshStateSchema, null),
} as const

/** A fingerprint of the account an import reads: a Diving-Fish username or QQ number, or the DXRating user (LXNS) */
export function proberAccount(source: ProberSource, account: string): string {
  return fingerprintText(`${source}\u0000${account}`)
}

/** The Diving-Fish account of the dialog's saved profile, or `null` when it names none, both, or an unauthenticated OAuth mode */
export function divingFishAccount(
  profile: { mode?: 'oauth' | 'public'; username?: string; qq?: string } | null,
  userId?: string | null,
): string | null {
  if (profile?.mode === 'oauth') {
    return userId ? proberAccount('diving-fish', `oauth:${userId}`) : null
  }
  const username = profile?.username?.trim()
  const qq = profile?.qq?.trim()
  if (username && qq) return null
  if (username) return proberAccount('diving-fish', `username:${username}`)
  if (qq) return proberAccount('diving-fish', `qq:${qq}`)
  return null
}

/** The maishift account fingerprint from the saved dialog profile (remembered `@handle` or connected OAuth user). */
export function maishiftAccount(
  userId: string | null,
  profile: { mode?: 'oauth' | 'handle'; handle?: string; region?: 'jp' | 'intl' } | null,
): string | null {
  if (!profile) return null
  const region = profile.region === 'intl' ? 'intl' : 'jp'
  const mode = profile.mode ?? (profile.handle?.trim() ? 'handle' : undefined)
  if (mode === 'oauth') {
    return userId ? proberAccount('maishift', `oauth:${userId}:${region}`) : null
  }
  if (mode === 'handle') {
    const handle = profile.handle?.trim().replace(/^@/, '').trim()
    return handle ? proberAccount('maishift', `handle:${handle}:${region}`) : null
  }
  return null
}

/** The Kamaitachi account fingerprint from the saved dialog profile (remembered user or connected OAuth user). */
export function kamaitachiAccount(
  userId: string | null,
  profile: { mode?: 'oauth' | 'public'; user?: string } | null,
): string | null {
  if (!profile) return null
  const mode = profile.mode ?? (profile.user?.trim() ? 'public' : undefined)
  if (mode === 'oauth') {
    return userId ? proberAccount('kamaitachi', `oauth:${userId}`) : null
  }
  if (mode === 'public') {
    const user = profile.user?.trim()
    return user ? proberAccount('kamaitachi', `public:${user}`) : null
  }
  return null
}

export type ProberRefreshDecision = NetAutoImportDecision | { run: false; reason: 'notImported' }

/** Whether the automatic refresh of a source may run now, and why not */
export function decideProberRefresh({
  state,
  account,
  now,
}: {
  state: ProberRefreshState | null
  /** `proberAccount` of the account the refresh would read now; `null` when there is none */
  account: string | null
  now: number
}): ProberRefreshDecision {
  // Opt-in: an import from this source succeeded for this very account
  if (!state || account === null || state.account !== account) return { run: false, reason: 'notImported' }
  return decideNetAutoImport({
    state: state.failures,
    lastSuccess: state.lastSuccess,
    credentials: account,
    now,
    minimumInterval: PROBER_REFRESH_INTERVAL,
  })
}

/** An import from the source succeeded (by hand or automatically): the refresh may run for this account */
export function recordProberSuccess(source: ProberSource, account: string, now: number = Date.now()) {
  proberRefreshStates[source].set({ account, lastSuccess: now, failures: null })
}

/**
 * An import from the source failed. Counted only for the account the refresh runs for: a failure before any success,
 * or with another account, says nothing about the refresh.
 */
export function recordProberFailure(
  source: ProberSource,
  account: string,
  failure: NetSyncFailure,
  now: number = Date.now(),
): ProberRefreshState | null {
  const state = proberRefreshStates[source].get()
  if (!state || state.account !== account) return null
  const next: ProberRefreshState = {
    ...state,
    failures: recordNetSyncFailure({ failure, region: null, state: state.failures, credentials: account, now }),
  }
  proberRefreshStates[source].set(next)
  return next
}

/** The visitor ended the connection (LXNS's disconnect): no refresh until they import again */
export function forgetProberSource(source: ProberSource) {
  proberRefreshStates[source].remove()
}

/** Diving-Fish answered with an error status (400: no such player; 403: their privacy setting) */
export class DivingFishRequestError extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(`Unsatisfactory status code: ${status}: ${body}`)
    this.name = 'DivingFishRequestError'
  }
}

/** Whether an LXNS import error means the connection is gone and the visitor has to connect again */
export function isLxnsReconnectError(error: unknown): boolean {
  if (error instanceof ServerImportFailedError)
    return error.code === 'connection_expired' || error.code === 'not_connected'
  // The DXRating session is gone, not the LXNS connection
  if (error instanceof ORPCError && error.code === 'UNAUTHORIZED') return false
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('expired') || message.includes('reconnect') || message.includes('authorize')
}

function isUpstreamOAuthReconnectError(error: unknown): boolean {
  if (error instanceof ServerImportFailedError) {
    return error.code === 'connection_expired' || error.code === 'not_connected'
  }
  if (error instanceof ORPCError) {
    const reason = (error.data as { reason?: unknown } | undefined)?.reason
    return reason === 'connection_expired' || reason === 'not_connected'
  }
  return false
}

/** Whether a Diving-Fish OAuth import error means the connection is gone and the visitor has to connect again. */
export function isDivingFishReconnectError(error: unknown): boolean {
  return isUpstreamOAuthReconnectError(error)
}

/** Whether a maishift OAuth import error means the connection is gone and the visitor has to connect again. */
export function isMaishiftReconnectError(error: unknown): boolean {
  return isUpstreamOAuthReconnectError(error)
}

/** Whether a Kamaitachi OAuth import error means the connection is gone and the visitor has to connect again. */
export function isKamaitachiReconnectError(error: unknown): boolean {
  return isUpstreamOAuthReconnectError(error)
}

/**
 * What a failed import means for the next refresh, or `null` when it says nothing about the source (another import
 * of the same source was running). Refusing the account pauses; anything else backs off.
 */
export function proberFailureOf(source: ProberSource, error: unknown): NetSyncFailure | null {
  if (error instanceof ImportAlreadyRunningError) return null
  if (source === 'lxns') return isLxnsReconnectError(error) ? 'invalidCredentials' : 'unavailable'
  if (source === 'maishift' || source === 'kamaitachi') {
    if (isUpstreamOAuthReconnectError(error)) return 'invalidCredentials'
    if (error instanceof ServerImportFailedError) {
      return error.code === 'not_found' ||
        error.code === 'not_public' ||
        error.code === 'forbidden' ||
        error.code === 'invalid_handle'
        ? 'invalidCredentials'
        : 'unavailable'
    }
    if (error instanceof ORPCError) {
      const reason = (error.data as { reason?: unknown } | undefined)?.reason
      return reason === 'not_found' || reason === 'not_public' || reason === 'invalid_handle'
        ? 'invalidCredentials'
        : 'unavailable'
    }
    return 'unavailable'
  }
  if (isDivingFishReconnectError(error)) return 'invalidCredentials'
  if (error instanceof DivingFishRequestError) {
    return error.status === 400 || error.status === 403 ? 'invalidCredentials' : 'unavailable'
  }
  if (error instanceof ServerImportFailedError) {
    return error.code === 'not_found' || error.code === 'forbidden' ? 'invalidCredentials' : 'unavailable'
  }
  return 'unavailable'
}

/**
 * The automatic refresh's server import key: tabs opened together attach to one job (§5.5). It names the attempt (the
 * failures in a row so far), because the server replays a known key whatever the job's status: a retry after a
 * backoff, which can fall in the same 6-hour window, needs a key of its own to reach the source again.
 */
export function autoProberImportKey(
  source: ProberSource,
  saveId: string,
  attempt: number,
  now: number = Date.now(),
): string {
  return `auto-${source}-${saveId}-${Math.floor(now / PROBER_REFRESH_INTERVAL)}-${attempt}`
}

/** The automatic refresh's attempt for `autoProberImportKey`: the source's failures in a row since its last success */
export function proberRefreshAttempt(source: ProberSource): number {
  return proberRefreshStates[source].get()?.failures?.consecutiveFailures ?? 0
}