import { Clock, Effect, Option } from 'effect'
import type { NetImportError, NetRequestError, RecentPlay } from '../../../lib/functions/client'
import type { PlaylogDetail, RecentRecord } from '../../../lib/functions/record'

// Per-play judgement tables for a NET import (gekichumai/meta#90). The owner's decisions: one playlog detail page per
// NEW recent play (the caller says which plays it already has), at most the 50 plays the recent page lists, and the
// tables are kept on the device only (nothing here is stored).
//
// Details are best effort and never fail an import: a page that fails or cannot be read stops the fetching (the next
// ones would most likely fail the same way, and each costs a request to SEGA), and the plays without a table are
// returned as they were. The pages are requested one at a time, inside a time budget, so a slow NET cannot push the
// whole import past the app's request timeout.

/** The recent page lists 50 plays; never more detail pages than that per import */
export const MAX_PLAYLOG_DETAILS = 50
/** Stop starting new detail requests this long after the first one */
export const PLAYLOG_DETAILS_BUDGET_MS = 40_000
/** One detail page may take this long */
export const PLAYLOG_DETAIL_TIMEOUT = '8 seconds'

export interface PlaylogDetailsRequest {
  /**
   * Fetch details only for plays strictly after this instant (the newest play the caller already has). Undefined or
   * null: every play on the recent page.
   */
  readonly after?: Date | null
}

export interface PlaylogDetailClient {
  fetchPlaylogDetailEffect: (idx: string) => Effect.Effect<PlaylogDetail | null, NetImportError | NetRequestError>
}

export interface PlaylogDetailsOutcome {
  readonly records: RecentRecord[]
  /** Detail pages requested */
  readonly requested: number
  /** Detail pages read into a table */
  readonly attached: number
  /** Why fetching stopped before the last new play, if it did */
  readonly stoppedBy?: 'failure' | 'budget'
}

/** Whether a play is new to the caller: played after `after`. A play without a readable time never is. */
export function isNewPlay(record: RecentRecord, after: Date | null | undefined): boolean {
  const timestamp = record.play.timestamp
  if (!timestamp) return false
  const playedAt = Date.parse(timestamp)
  if (Number.isNaN(playedAt)) return false
  return after == null || playedAt > after.getTime()
}

/** The recent records, each new play with its playlog detail when it could be read */
export const attachPlaylogDetailsEffect = (
  client: PlaylogDetailClient,
  plays: readonly RecentPlay[],
  request: PlaylogDetailsRequest,
) =>
  Effect.gen(function* () {
    const records = plays.map((play) => play.record)
    const wanted = plays
      .map((play, index) => ({ index, idx: play.playlogIdx, record: play.record }))
      .filter(
        (play): play is { index: number; idx: string; record: RecentRecord } =>
          Boolean(play.idx) && isNewPlay(play.record, request.after),
      )
      .slice(0, MAX_PLAYLOG_DETAILS)
    const startedAt = yield* Clock.currentTimeMillis
    let requested = 0
    let attached = 0
    let stoppedBy: PlaylogDetailsOutcome['stoppedBy']
    for (const play of wanted) {
      const now = yield* Clock.currentTimeMillis
      if (now - startedAt >= PLAYLOG_DETAILS_BUDGET_MS) {
        stoppedBy = 'budget'
        break
      }
      requested += 1
      const detail = yield* client
        .fetchPlaylogDetailEffect(play.idx)
        .pipe(Effect.timeout(PLAYLOG_DETAIL_TIMEOUT), Effect.option, Effect.map(Option.getOrNull))
      if (!detail) {
        stoppedBy = 'failure'
        break
      }
      records[play.index] = { ...play.record, playlogDetail: detail }
      attached += 1
    }
    return { records, requested, attached, stoppedBy } satisfies PlaylogDetailsOutcome
  })