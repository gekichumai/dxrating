import { Clock, Effect } from 'effect'
import type { NetImportError, NetRequestError, RecentPlay } from '../../../lib/functions/client'
import { NO_NOTES, type NoNotes } from '../../../lib/functions/parsePlaylogDetail'
import type { PlaylogDetail, RecentRecord } from '../../../lib/functions/record'

// Per-play judgement tables for a NET import (gekichumai/meta#90). The owner's decisions: one playlog detail page per
// NEW recent play (the caller says which plays it already has), at most the 50 plays the recent page lists, and the
// tables are kept on the device only (nothing here is stored).
//
// Details are best effort and never fail an import. A page that fails (an error page, a redirect, a timeout) stops the
// fetching: the next ones would most likely fail the same way, and each costs a request to SEGA. A play without notes
// (a KALEIDXSCOPE stage: the table is there, every row blank) has no table to attach, and the fetching goes on. A page
// that answers but cannot be read leaves its play without a table and the fetching goes on too, unless
// {@link MAX_UNREADABLE_IN_A_ROW} pages in a row cannot be read (the layout changed: stop asking). The plays without a
// table are returned as they were. The pages are requested one at a time, inside a time budget, so a slow
// NET cannot push the whole import past the app's request timeout.

/** The recent page lists 50 plays; never more detail pages than that per import */
export const MAX_PLAYLOG_DETAILS = 50
/** Stop starting new detail requests this long after the first one */
export const PLAYLOG_DETAILS_BUDGET_MS = 40_000
/** One detail page may take this long */
export const PLAYLOG_DETAIL_TIMEOUT = '8 seconds'
/** Stop after this many pages in a row that answered but could not be read */
export const MAX_UNREADABLE_IN_A_ROW = 3

export interface PlaylogDetailsRequest {
  /**
   * Fetch details only for plays strictly after this instant (the newest play the caller already has). Undefined or
   * null: every play on the recent page.
   */
  readonly after?: Date | null
}

export interface PlaylogDetailClient {
  fetchPlaylogDetailEffect: (
    idx: string,
  ) => Effect.Effect<PlaylogDetail | NoNotes | null, NetImportError | NetRequestError>
}

export interface PlaylogDetailsOutcome {
  readonly records: RecentRecord[]
  /** New plays with a detail form, at most {@link MAX_PLAYLOG_DETAILS}: the pages the import wanted */
  readonly wanted: number
  /** Detail pages requested */
  readonly requested: number
  /** Detail pages read into a table */
  readonly attached: number
  /** Detail pages that answered but had no readable table */
  readonly unreadable: number
  /** Detail pages read whose table counts no notes (a KALEIDXSCOPE stage): nothing to attach, and not a misread */
  readonly noNotes: number
  /**
   * Why fetching stopped before the last new play, if it did: a page `failure` (error page, redirect, NET error), a
   * page `timeout`, {@link MAX_UNREADABLE_IN_A_ROW} `unreadable` pages in a row, or the time `budget`
   */
  readonly stoppedBy?: 'failure' | 'timeout' | 'unreadable' | 'budget'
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
    let unreadable = 0
    let noNotes = 0
    let unreadableInARow = 0
    let stoppedBy: PlaylogDetailsOutcome['stoppedBy']
    for (const play of wanted) {
      const now = yield* Clock.currentTimeMillis
      if (now - startedAt >= PLAYLOG_DETAILS_BUDGET_MS) {
        stoppedBy = 'budget'
        break
      }
      requested += 1
      const answer = yield* client.fetchPlaylogDetailEffect(play.idx).pipe(
        Effect.map((detail) =>
          detail === NO_NOTES ? ('no-notes' as const) : detail ? ({ detail } as const) : ('unreadable' as const),
        ),
        Effect.timeoutOrElse({ duration: PLAYLOG_DETAIL_TIMEOUT, orElse: () => Effect.succeed('timeout' as const) }),
        Effect.orElseSucceed(() => 'failure' as const),
      )
      if (answer === 'failure' || answer === 'timeout') {
        stoppedBy = answer
        break
      }
      if (answer === 'unreadable') {
        unreadable += 1
        unreadableInARow += 1
        if (unreadableInARow >= MAX_UNREADABLE_IN_A_ROW) {
          stoppedBy = 'unreadable'
          break
        }
        continue
      }
      // a page that reads, with or without notes, says the layout still parses
      unreadableInARow = 0
      if (answer === 'no-notes') {
        noNotes += 1
        continue
      }
      records[play.index] = { ...play.record, playlogDetail: answer.detail }
      attached += 1
    }
    return {
      records,
      wanted: wanted.length,
      requested,
      attached,
      unreadable,
      noNotes,
      ...(stoppedBy ? { stoppedBy } : {}),
    } satisfies PlaylogDetailsOutcome
  })