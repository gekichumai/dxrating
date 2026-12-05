import { ORPCError } from '@orpc/client'

/**
 * Where a visit to the daily puzzle came from (gekichumai/meta#99). The app's own links to /daily add `?from=<entry>`,
 * and the page drops it from the address once it has read it; a shared result links with `utm_source=daily` and
 * `utm_medium=share`, which stay in the address for PostHog's own page view.
 */
export const DAILY_PUZZLE_LINK_ENTRIES = ['home', 'rating', 'recap', 'hub'] as const

/** A link inside the app that opens the puzzle: the home card, the /rating entry, the import recap, a song hub */
export type DailyPuzzleLinkEntry = (typeof DAILY_PUZZLE_LINK_ENTRIES)[number]

/** `share`: a link from a shared result; `direct`: anything else (a bookmark, a typed or pasted address) */
export type DailyPuzzleEntry = DailyPuzzleLinkEntry | 'share' | 'direct'

/** The query parameter the app's links to /daily carry */
export const DAILY_PUZZLE_ENTRY_PARAM = 'from'

export const isDailyPuzzleLinkEntry = (value: unknown): value is DailyPuzzleLinkEntry =>
  (DAILY_PUZZLE_LINK_ENTRIES as readonly unknown[]).includes(value)

/** The link a shared result carries */
export const DAILY_PUZZLE_SHARE_URL = 'https://dxrating.net/daily?utm_source=daily&utm_medium=share'

/** The entry a page load of /daily came through, from its query string (`window.location.search`) */
export const readDailyPuzzleEntry = (search: string): DailyPuzzleEntry => {
  const params = new URLSearchParams(search)
  const from = params.get(DAILY_PUZZLE_ENTRY_PARAM)
  if (isDailyPuzzleLinkEntry(from)) return from
  if (params.get('utm_source') === 'daily' && params.get('utm_medium') === 'share') return 'share'
  return 'direct'
}

/**
 * The query string without `from`, or null when it has none. Every other parameter stays: PostHog reads the utm
 * parameters off the address when it loads, which may be after the page has read its entry.
 */
export const withoutDailyPuzzleEntry = (search: string): string | null => {
  const params = new URLSearchParams(search)
  if (!params.has(DAILY_PUZZLE_ENTRY_PARAM)) return null
  params.delete(DAILY_PUZZLE_ENTRY_PARAM)
  const rest = params.toString()
  return rest ? `?${rest}` : ''
}

/**
 * Why a guess failed, as a kind and nothing else (no message, no song): `chunk` when the puzzle's API client did not
 * load, `offline` or `network` when the request never got an answer, and the server's answer otherwise. The server
 * answers `not_open` for a puzzle that has not started, `rejected` for a song it cannot take, and `unavailable` while
 * its catalog loads or the puzzle has no answer.
 */
export type DailyGuessErrorKind =
  | 'chunk'
  | 'offline'
  | 'network'
  | 'not_open'
  | 'rejected'
  | 'rate_limited'
  | 'unavailable'
  | 'server'
  | 'unknown'

/** The server's answer by its oRPC code (MALFORMED_ORPC_RESPONSE: an answer that was not the API's, such as a 502 page) */
const SERVER_ERROR_KINDS: Partial<Record<string, DailyGuessErrorKind>> = {
  NOT_FOUND: 'not_open',
  BAD_REQUEST: 'rejected',
  UNPROCESSABLE_CONTENT: 'rejected',
  TOO_MANY_REQUESTS: 'rate_limited',
  SERVICE_UNAVAILABLE: 'unavailable',
  INTERNAL_SERVER_ERROR: 'server',
  BAD_GATEWAY: 'server',
  GATEWAY_TIMEOUT: 'server',
  MALFORMED_ORPC_RESPONSE: 'server',
}

export const dailyGuessErrorKind = (
  error: unknown,
  stage: 'load' | 'request',
  online: boolean = typeof navigator === 'undefined' || navigator.onLine,
): DailyGuessErrorKind => {
  if (stage === 'load') return 'chunk'
  if (error instanceof ORPCError) return SERVER_ERROR_KINDS[String(error.code)] ?? 'unknown'
  // fetch rejects with a TypeError when no answer arrives (offline, DNS, CORS, a dropped connection)
  if (error instanceof TypeError) return online ? 'network' : 'offline'
  return 'unknown'
}