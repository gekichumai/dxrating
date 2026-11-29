import { Effect, Fiber, ManagedRuntime } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'
import { NetImportError } from '../../../lib/functions/client'
import type { RecentPlay } from '../../../lib/functions/client'
import type { PlaylogDetail, RecentRecord } from '../../../lib/functions/record'
import { NO_NOTES, type NoNotes } from '../../../lib/functions/parsePlaylogDetail'
import { attachPlaylogDetailsEffect, isNewPlay, MAX_PLAYLOG_DETAILS, type PlaylogDetailClient } from './playlog-details'

// meta#90: one detail page per new play, best effort. Made-up plays only (the page parser has its own tests).
const detail = (miss: number): PlaylogDetail => ({
  judgements: {
    tap: { criticalPerfect: 100 - miss, perfect: 0, great: 0, good: 0, miss },
    hold: { criticalPerfect: 1, perfect: 0, great: 0, good: 0, miss: 0 },
    slide: { criticalPerfect: 1, perfect: 0, great: 0, good: 0, miss: 0 },
    touch: null,
    break: { criticalPerfect: 1, perfect: 0, great: 0, good: 0, miss: 0 },
  },
  fast: 1,
  late: 2,
  maxCombo: { achieved: 50, total: 103 },
  maxSync: null,
})

// `null`: no timestamp / no detail form
const record = (minute: number, timestamp: string | null = stamp(minute)): RecentRecord => ({
  sheet: { songId: `Song ${minute}`, type: 'dx', difficulty: 'master' },
  achievement: { rate: 1005000, dxScore: { achieved: 300, total: 309 }, flags: [] },
  play: { track: 1, timestamp: timestamp ?? undefined },
})
const stamp = (minute: number) => `2026-11-20T12:${String(minute).padStart(2, '0')}:00+09:00`
const play = (minute: number, idx: string | null = `idx-${minute}`): RecentPlay =>
  idx ? { record: record(minute), playlogIdx: idx } : { record: record(minute) }

const stubClient = (answer: (idx: string) => Effect.Effect<PlaylogDetail | NoNotes | null, NetImportError>) => {
  const requested: string[] = []
  const client: PlaylogDetailClient = {
    fetchPlaylogDetailEffect: (idx) => {
      requested.push(idx)
      return answer(idx)
    },
  }
  return { client, requested }
}

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

/** Runs on a test clock that moves only when the test adjusts it */
const withTestClock = async <A, E>(effect: Effect.Effect<A, E>) => {
  const runtime = ManagedRuntime.make(TestClock.layer())
  try {
    return await runtime.runPromise(effect)
  } finally {
    await runtime.dispose()
  }
}

describe('new plays', () => {
  it('are the plays after the caller’s newest one, or every play without one', () => {
    expect(isNewPlay(record(41), new Date('2026-11-20T03:40:00Z'))).toBe(true)
    expect(isNewPlay(record(40), new Date('2026-11-20T03:40:00Z'))).toBe(false)
    expect(isNewPlay(record(39), new Date('2026-11-20T03:40:00Z'))).toBe(false)
    expect(isNewPlay(record(1), null)).toBe(true)
    expect(isNewPlay(record(1, null), null)).toBe(false)
    expect(isNewPlay(record(1, 'not a date'), null)).toBe(false)
  })
})

describe('attaching playlog details', () => {
  it('fetches only the new plays that have a detail form, newest first, and keeps the rest as they were', async () => {
    const { client, requested } = stubClient((idx) => Effect.succeed(detail(Number(idx.slice(4)) % 3)))
    const plays = [play(45), play(44, null), play(43), play(40), play(30)]
    const outcome = await run(attachPlaylogDetailsEffect(client, plays, { after: new Date('2026-11-20T03:40:00Z') }))
    expect(requested).toEqual(['idx-45', 'idx-43'])
    expect(outcome.requested).toBe(2)
    expect(outcome.attached).toBe(2)
    expect(outcome.stoppedBy).toBeUndefined()
    expect(outcome.records.map((r) => r.playlogDetail?.judgements.tap.miss)).toEqual([
      0,
      undefined,
      1,
      undefined,
      undefined,
    ])
    // the records keep their order and every other field
    expect(outcome.records.map((r) => r.sheet.songId)).toEqual(plays.map((p) => p.record.sheet.songId))
    expect(outcome.records[1]).toBe(plays[1]!.record)
  })

  it('stops at the first page that fails, and keeps what it has', async () => {
    const failing = stubClient((idx) =>
      idx === 'idx-44' ? Effect.fail(new NetImportError('UNKNOWN_ERROR')) : Effect.succeed(detail(0)),
    )
    const failed = await run(attachPlaylogDetailsEffect(failing.client, [play(45), play(44), play(43)], {}))
    expect(failing.requested).toEqual(['idx-45', 'idx-44'])
    expect(failed).toMatchObject({ stoppedBy: 'failure', wanted: 3, requested: 2, attached: 1, unreadable: 0 })
    expect(failed.records.map((r) => Boolean(r.playlogDetail))).toEqual([true, false, false])
  })

  it('goes past a page it cannot read, and stops after three in a row', async () => {
    // one odd page among ordinary plays: only that play goes without a table
    const one = stubClient((idx) => Effect.succeed(idx === 'idx-44' ? null : detail(0)))
    const skipped = await run(attachPlaylogDetailsEffect(one.client, [play(45), play(44), play(43)], {}))
    expect(one.requested).toEqual(['idx-45', 'idx-44', 'idx-43'])
    expect(skipped).toMatchObject({ wanted: 3, requested: 3, attached: 2, unreadable: 1, noNotes: 0 })
    expect(skipped.stoppedBy).toBeUndefined()
    expect(skipped.records.map((r) => Boolean(r.playlogDetail))).toEqual([true, false, true])

    // a layout the parser no longer reads: stop asking SEGA after three pages
    const none = stubClient(() => Effect.succeed(null))
    const empty = await run(
      attachPlaylogDetailsEffect(none.client, [play(45), play(44), play(43), play(42), play(41)], {}),
    )
    expect(none.requested).toEqual(['idx-45', 'idx-44', 'idx-43'])
    expect(empty).toMatchObject({ stoppedBy: 'unreadable', wanted: 5, requested: 3, attached: 0, unreadable: 3 })
  })

  it('goes past plays without notes however many there are, and counts them apart from unreadable pages', async () => {
    // four KALEIDXSCOPE stages in a row, then an ordinary play: not a layout change, so nothing stops
    const { client, requested } = stubClient((idx) => Effect.succeed(idx === 'idx-41' ? detail(0) : NO_NOTES))
    const plays = [45, 44, 43, 42, 41].map((minute) => play(minute))
    const outcome = await run(attachPlaylogDetailsEffect(client, plays, {}))
    expect(requested).toEqual(['idx-45', 'idx-44', 'idx-43', 'idx-42', 'idx-41'])
    expect(outcome).toMatchObject({ wanted: 5, requested: 5, attached: 1, unreadable: 0, noNotes: 4 })
    expect(outcome.stoppedBy).toBeUndefined()
    expect(outcome.records.map((r) => Boolean(r.playlogDetail))).toEqual([false, false, false, false, true])

    // a play without notes reads fine, so it breaks a run of unreadable pages
    const mixed = stubClient((idx) => Effect.succeed(idx === 'idx-43' ? NO_NOTES : null))
    const broken = await run(
      attachPlaylogDetailsEffect(
        mixed.client,
        [45, 44, 43, 42, 41, 40].map((minute) => play(minute)),
        {},
      ),
    )
    expect(mixed.requested).toEqual(['idx-45', 'idx-44', 'idx-43', 'idx-42', 'idx-41', 'idx-40'])
    expect(broken).toMatchObject({ stoppedBy: 'unreadable', unreadable: 5, noNotes: 1 })
  })

  it('requests at most 50 pages', async () => {
    const { client, requested } = stubClient(() => Effect.succeed(detail(0)))
    const plays = Array.from({ length: 60 }, (_, index) => ({
      record: {
        ...record(0),
        play: { track: 1, timestamp: `2026-11-20T${String(index % 24).padStart(2, '0')}:00:00Z` },
      },
      playlogIdx: `idx-${index}`,
    }))
    const outcome = await run(attachPlaylogDetailsEffect(client, plays, { after: null }))
    expect(requested).toHaveLength(MAX_PLAYLOG_DETAILS)
    expect(outcome.attached).toBe(MAX_PLAYLOG_DETAILS)
  })

  it('stops starting requests once the time budget is spent', async () => {
    // every page takes 7 s on the test clock (under its 8 s timeout): the seventh would start 42 s in, past the budget
    const { client, requested } = stubClient(() => Effect.as(TestClock.adjust('7 seconds'), detail(0)))
    const plays = [45, 44, 43, 42, 41, 40, 39].map((minute) => play(minute))
    const outcome = await withTestClock(attachPlaylogDetailsEffect(client, plays, {}))
    expect(requested).toEqual(['idx-45', 'idx-44', 'idx-43', 'idx-42', 'idx-41', 'idx-40'])
    expect(outcome.attached).toBe(6)
    expect(outcome.stoppedBy).toBe('budget')
  })

  it('gives up on a page that takes longer than its timeout', async () => {
    const { client, requested } = stubClient(() => Effect.as(Effect.sleep('15 seconds'), detail(0)))
    const outcome = await withTestClock(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(attachPlaylogDetailsEffect(client, [play(45), play(44)], {}))
        yield* TestClock.adjust('10 seconds')
        return yield* Fiber.join(fiber)
      }),
    )
    expect(requested).toEqual(['idx-45'])
    expect(outcome.stoppedBy).toBe('timeout')
  })
})