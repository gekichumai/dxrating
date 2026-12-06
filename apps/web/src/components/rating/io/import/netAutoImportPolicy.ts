import { z } from 'zod'

// When the automatic maimai NET import may run (gekichumai/meta#99). A port of the iOS app's `MaimaiNETSyncPolicy`
// (gekichumai/dxrating-ios#58, `Features/Rating/MaimaiNETAutoSync.swift`).
//
// Every automatic import sends the saved SEGA ID and password to SEGA from DXRating's server. Before this, the web
// tried again on every visit after any failure: a rejected password went to SEGA again and again (209 automatic
// invalid_credentials failures from 67 people in 30 days), which can keep a SEGA ID locked and is the likeliest reason
// for SEGA to block the server for everyone. So:
//
// - a rejected login (`INVALID_CREDENTIALS`) or SEGA's lockout (`LOGIN_RESTRICTED`) pauses the automatic import until
//   the saved credentials change or an import succeeds; the player sees one notice with "retry now";
// - maintenance waits for the end of the server's daily window when it is inside it, else an hour;
// - any other failure backs off: an hour, doubling per failure in a row, at most a day;
// - a success clears it all. A transient failure never shows anything by itself: it only moves the next attempt.

/** Why an automatic import failed, as far as the next attempt is concerned */
export type NetSyncFailure = 'maintenance' | 'invalidCredentials' | 'loginRestricted' | 'unavailable'

/** The failure an import's error code means (`NetImportError.code`, or anything else for an unexpected error) */
export function netSyncFailureOf(code: string | null): NetSyncFailure {
  switch (code) {
    case 'NET_MAINTENANCE':
      return 'maintenance'
    case 'INVALID_CREDENTIALS':
      return 'invalidCredentials'
    case 'LOGIN_RESTRICTED':
      return 'loginRestricted'
    default:
      return 'unavailable'
  }
}

/** What the browser remembers between automatic imports; losing it only makes the next import run sooner */
export const netSyncStateSchema = z.object({
  /** Failures in a row since the last success */
  consecutiveFailures: z.number().int().nonnegative(),
  lastFailure: z.enum(['maintenance', 'invalidCredentials', 'loginRestricted', 'unavailable']),
  /** Epoch milliseconds */
  lastFailureAt: z.number(),
  /** No automatic import before this time (epoch milliseconds) */
  notBefore: z.number().nullable(),
  /** The automatic import waits for the player: SEGA refused the saved credentials */
  pausedForCredentials: z.boolean(),
  /** `credentialsFingerprint` of the credentials that failed: new ones lift the pause */
  credentials: z.string(),
})

export type NetSyncState = z.infer<typeof netSyncStateSchema>

export const NET_SYNC_POLICY = {
  /** The usual gap after a success, as before this policy */
  minimumInterval: 15 * 60 * 1000,
  /** The first retry after a server or network failure; doubles per failure */
  unavailableBackoff: 60 * 60 * 1000,
  /** How long to wait after maintenance when no window is known */
  maintenanceRetry: 60 * 60 * 1000,
  /** No backoff grows past this */
  maximumBackoff: 24 * 60 * 60 * 1000,
  /** After the daily window, so the import does not land on the minute maimai NET reopens */
  maintenanceGrace: 5 * 60 * 1000,
} as const

export type NetAutoImportDecision =
  | { run: true }
  | { run: false; reason: 'cooldown'; elapsedMs: number }
  | { run: false; reason: 'paused'; failure: 'invalidCredentials' | 'loginRestricted' }
  | { run: false; reason: 'backoff'; until: number }

const JST_OFFSET_MS = 9 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

/**
 * Each maimai NET server's daily maintenance as [start, end) hours in Japan time, the backend's `netMaintenanceWindow`:
 * Japan (maimaidx.jp) 4:00 to 7:00 JST, International (maimaidx-eng.com) 1:00 to 2:00 JST
 */
const DAILY_MAINTENANCE = { jp: { start: 4, end: 7 }, intl: { start: 1, end: 2 } } as const

/** The end of a region's daily maimai NET maintenance when `now` is inside it, or null */
export function dailyMaintenanceEnd(region: 'jp' | 'intl' | null, now: number): number | null {
  if (region === null) return null
  const { start, end } = DAILY_MAINTENANCE[region]
  const japan = new Date(now + JST_OFFSET_MS)
  const hour = japan.getUTCHours()
  if (hour < start || hour >= end) return null
  return Date.UTC(japan.getUTCFullYear(), japan.getUTCMonth(), japan.getUTCDate()) - JST_OFFSET_MS + end * HOUR_MS
}

/**
 * A short fingerprint of saved credentials, so a failure record can tell whether they changed since. Not a secret:
 * the credentials themselves sit next to it in the same storage.
 */
export function credentialsFingerprint(credentials: { region: string; username: string; password: string }): string {
  return fingerprintText(`${credentials.region}\u0000${credentials.username}\u0000${credentials.password}`)
}

/** A short, stable FNV-1a fingerprint of a string: tells two values apart without keeping either */
export function fingerprintText(text: string): string {
  let hash = 0x811c9dc5
  for (const char of text) {
    hash ^= char.codePointAt(0)!
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(36)
}

/** Whether the automatic import may run now, and why not */
export function decideNetAutoImport({
  state,
  lastSuccess,
  credentials,
  now,
  minimumInterval = NET_SYNC_POLICY.minimumInterval,
}: {
  state: NetSyncState | null
  lastSuccess: number | null
  /** `credentialsFingerprint` of the saved credentials now */
  credentials: string | null
  now: number
  /** The gap after a success; maimai NET's 15 minutes by default (the CN probers pass their own) */
  minimumInterval?: number
}): NetAutoImportDecision {
  // A record of other credentials says nothing about these: the player typed a new password
  const current = state && state.credentials === credentials ? state : null
  if (current?.pausedForCredentials) {
    return {
      run: false,
      reason: 'paused',
      failure: current.lastFailure === 'loginRestricted' ? 'loginRestricted' : 'invalidCredentials',
    }
  }
  if (current?.notBefore != null) {
    // A backoff replaces the usual interval once it has passed
    return now < current.notBefore ? { run: false, reason: 'backoff', until: current.notBefore } : { run: true }
  }
  if (lastSuccess !== null && now - lastSuccess < minimumInterval) {
    return { run: false, reason: 'cooldown', elapsedMs: now - lastSuccess }
  }
  return { run: true }
}

const backoff = (base: number, failures: number) =>
  Math.min(base * 2 ** Math.min(Math.max(0, failures - 1), 16), NET_SYNC_POLICY.maximumBackoff)

/** The state after a failed import that used the saved credentials */
export function recordNetSyncFailure({
  failure,
  region,
  state,
  credentials,
  now,
}: {
  failure: NetSyncFailure
  /** The maimai NET region, for its daily maintenance window; `null` for a source without one */
  region: 'jp' | 'intl' | null
  state: NetSyncState | null
  credentials: string
  now: number
}): NetSyncState {
  const previous = state && state.credentials === credentials ? state.consecutiveFailures : 0
  const consecutiveFailures = previous + 1
  const base = { consecutiveFailures, lastFailure: failure, lastFailureAt: now, credentials }
  switch (failure) {
    case 'invalidCredentials':
    case 'loginRestricted':
      return { ...base, notBefore: null, pausedForCredentials: true }
    case 'maintenance': {
      const end = dailyMaintenanceEnd(region, now)
      return {
        ...base,
        notBefore: end !== null ? end + NET_SYNC_POLICY.maintenanceGrace : now + NET_SYNC_POLICY.maintenanceRetry,
        pausedForCredentials: false,
      }
    }
    case 'unavailable':
      return {
        ...base,
        notBefore: now + backoff(NET_SYNC_POLICY.unavailableBackoff, consecutiveFailures),
        pausedForCredentials: false,
      }
  }
}