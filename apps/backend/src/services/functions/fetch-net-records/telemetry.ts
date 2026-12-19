import { NetImportError, type NetImportErrorCode } from '../../../lib/functions/client'
import { Sentry } from '../../../lib/functions/sentry'

// Metrics and logs of maimai NET imports, the same on every route (the SSE and JSON functions, the oRPC API and the
// cloud save server job): runNetImport (run.ts) records them, so no route can leave them out.
//
// - net_fetch.success (counter) per import that returned records: the success baseline, and what the per-region
//   "no successes" alert watches. net_fetch.duration / music_records / recent_records (distributions) as before.
// - net_fetch.failure (counter) per failed import, with `outcome`: a slug of our error code. error_code stays for old
//   queries, but Sentry scrubs its INVALID_CREDENTIALS value to [Filtered] (it contains "credentials"), so group by
//   outcome instead.
// - net_fetch.failure_without_success (counter) per failure, other than maintenance, while the region has had no
//   success for NO_SUCCESS_WINDOW_MS: what the per-region "imports are down" monitors in Sentry count. The clock starts
//   at process start, so a deploy does not alert by itself.
// - A warning log per failure with the step, NET's ERROR CODE and what SEGA's page said (pageSignals in client.ts).
//
// None of it holds a URL, an address or anything the person typed.

export type NetRoute = 'sse' | 'json' | 'api' | 'server_import'

/** How long a region may go without a successful import before its failures count as an outage */
export const NO_SUCCESS_WINDOW_MS = 2 * 60 * 60 * 1000
const processStartedAt = Date.now()
const lastSuccessAt = new Map<string, number>()

/** Our error codes as words Sentry's scrubber leaves alone */
const OUTCOMES: Record<NetImportErrorCode, string> = {
  NET_MAINTENANCE: 'maintenance',
  INVALID_CREDENTIALS: 'login_rejected',
  LOGIN_RESTRICTED: 'login_restricted',
  AIME_CARD_UNAVAILABLE: 'no_aime_card',
  TOKEN_ERROR: 'login_page_changed',
  UNKNOWN_ERROR: 'net_error_page',
  INTERNAL_ERROR: 'internal',
}

export const netOutcome = (error: unknown) =>
  error instanceof NetImportError ? (OUTCOMES[error.code] ?? 'other') : 'unexpected'

export function recordNetSuccess(
  region: string,
  route: NetRoute,
  /** `recent` is left out by an import that reads no recent plays (a cloud save job) */
  result: { durationMs: number; recent?: number; music: number },
) {
  const attributes = { region, route }
  lastSuccessAt.set(region, Date.now())
  Sentry.metrics.count('net_fetch.success', 1, { attributes })
  Sentry.metrics.distribution('net_fetch.duration', result.durationMs, { unit: 'millisecond', attributes })
  Sentry.metrics.distribution('net_fetch.music_records', result.music, { unit: 'none', attributes })
  if (result.recent !== undefined) {
    Sentry.metrics.distribution('net_fetch.recent_records', result.recent, { unit: 'none', attributes })
  }
}

export function recordNetFailure(region: string, route: NetRoute, error: unknown) {
  const net = error instanceof NetImportError ? error : undefined
  const outcome = netOutcome(error)
  Sentry.metrics.count('net_fetch.failure', 1, {
    attributes: {
      region,
      route,
      outcome,
      error_code: net?.code ?? 'unknown',
      step: net?.step ?? 'unknown',
      net_error_code: net?.netErrorCode ?? 'none',
    },
  })
  const sinceSuccess = Date.now() - (lastSuccessAt.get(region) ?? processStartedAt)
  if (outcome !== 'maintenance' && sinceSuccess >= NO_SUCCESS_WINDOW_MS) {
    Sentry.metrics.count('net_fetch.failure_without_success', 1, { attributes: { region, route, outcome } })
  }
  Sentry.logger.warn('maimai NET import failed', {
    region,
    route,
    outcome,
    step: net?.step ?? 'unknown',
    net_error_code: net?.netErrorCode ?? 'none',
    upstream_message: net?.upstreamMessage ?? 'none',
  })
}
// The player profile and the playlog details of an import (gekichumai/dxrating-ios#245). Both are best effort and
// never fail an import, so without these nobody could tell from production why an icon or a breakdown was missing.
//
// - net_profile.asset (counter) per picture the page showed, with `kind` (icon / plate) and `outcome` (cached,
//   matched, no-candidate, no-match, claimed-elsewhere, timeout, error). no-candidate and no-match are sightings the
//   shipped index cannot resolve: the operator's `pnpm net-assets:backfill` does (apps/backend/CLAUDE.md), and a
//   warning log says so with the index's export.
// - net_profile.page (counter) per import with `page` (read, empty, timeout, error).
// - net_fetch.playlog_details (counter) per import that asked for details, with `stopped_by`, and
//   net_fetch.playlog_detail_pages (counter) of pages by `result` (attached, unreadable, no_notes, not_attached).
//   `unreadable` is a page the parser could not read (a layout change shows here); `no_notes` is a page read whose
//   play has no notes (a KALEIDXSCOPE stage), kept apart so ordinary play does not look like a parser break.
// - One breadcrumb each, with the same numbers, so a traced import says what happened.
//
// None of it holds a name, a title, a NET file name or anything the person typed.

/** What {@link recordPlayerProfile} needs of a profile report (see `PlayerProfileReport` in net-assets) */
export interface PlayerProfileTelemetry {
  readonly page: string
  readonly name: boolean
  readonly title: boolean
  readonly icon: string
  readonly plate: string
  readonly index: string
}

const UNRESOLVED_OUTCOMES = new Set(['no-candidate', 'no-match'])

export function recordPlayerProfile(region: string, route: NetRoute, report: PlayerProfileTelemetry) {
  const attributes = { region, route }
  Sentry.addBreadcrumb({
    category: 'net-profile',
    message: 'Read the maimai NET player profile',
    level: 'info',
    data: {
      region,
      page: report.page,
      name: report.name,
      title: report.title,
      icon: report.icon,
      plate: report.plate,
      index: report.index,
    },
  })
  Sentry.metrics.count('net_profile.page', 1, { attributes: { ...attributes, page: report.page } })
  for (const [kind, outcome] of [
    ['icon', report.icon],
    ['plate', report.plate],
  ] as const) {
    if (outcome === 'not-seen') continue
    Sentry.metrics.count('net_profile.asset', 1, { attributes: { ...attributes, kind, outcome } })
    if (UNRESOLVED_OUTCOMES.has(outcome)) {
      Sentry.logger.warn('maimai NET picture not in the asset index: run net-assets:backfill', {
        region,
        kind,
        outcome,
        index: report.index,
      })
    }
  }
}

/** What {@link recordPlaylogDetails} needs of an attach outcome (see `PlaylogDetailsOutcome`) */
export interface PlaylogDetailsTelemetry {
  readonly wanted: number
  readonly requested: number
  readonly attached: number
  readonly unreadable: number
  readonly noNotes?: number
  readonly stoppedBy?: string
}

export function recordPlaylogDetails(region: string, route: NetRoute, outcome: PlaylogDetailsTelemetry) {
  const stoppedBy = outcome.stoppedBy ?? 'none'
  const noNotes = outcome.noNotes ?? 0
  // wanted but never attached: the page that failed and the ones after a stop
  const notAttached = outcome.wanted - outcome.attached - outcome.unreadable - noNotes
  Sentry.addBreadcrumb({
    category: 'fetch',
    message: 'Fetched playlog details',
    level: 'info',
    data: {
      region,
      wanted: outcome.wanted,
      requested: outcome.requested,
      attached: outcome.attached,
      unreadable: outcome.unreadable,
      noNotes,
      notAttached,
      stoppedBy,
    },
  })
  const attributes = { region, route }
  Sentry.metrics.count('net_fetch.playlog_details', 1, { attributes: { ...attributes, stopped_by: stoppedBy } })
  for (const [result, count] of [
    ['attached', outcome.attached],
    ['unreadable', outcome.unreadable],
    ['no_notes', noNotes],
    ['not_attached', notAttached],
  ] as const) {
    if (count > 0)
      Sentry.metrics.count('net_fetch.playlog_detail_pages', count, { attributes: { ...attributes, result } })
  }
}