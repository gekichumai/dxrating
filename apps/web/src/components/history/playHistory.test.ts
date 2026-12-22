import { DifficultyEnum } from '@gekichumai/dxdata'
import type { VersionedSheet } from '@gekichumai/maimai-domain'
import { describe, expect, it } from 'vite-plus/test'
import {
  ALL_DIFFICULTIES,
  DEFAULT_PLAY_FILTER,
  dailyPlayCounts,
  difficultySummary,
  highestAchievement,
  judgementTotals,
  levelScatter,
  matchesFilter,
  mostPlayedSongs,
  toPlayRow,
  type PlayRow,
} from './playHistory'

const row = (overrides: Partial<PlayRow> = {}): PlayRow => ({
  id: '1',
  playedAt: new Date(2026, 9, 4, 12).toISOString(),
  sheetId: 'sheet-a',
  songId: 'song-a',
  title: 'Song A',
  artist: 'Artist A',
  difficulty: DifficultyEnum.Master,
  internalLevel: 13.5,
  achievement: 99,
  judgements: null,
  ...overrides,
})

const judgementRow = (n: number) => ({ criticalPerfect: n, perfect: n, great: n, good: n, miss: n })

describe('toPlayRow', () => {
  const sheet = {
    songId: 'song-a',
    title: 'Song A',
    artist: 'Artist A',
    difficulty: DifficultyEnum.Expert,
    internalLevelValue: 12.7,
  } as VersionedSheet

  it('sums judgements over every note type and turns achievement into percent', () => {
    const result = toPlayRow(
      {
        id: 7,
        sheetId: 'sheet-a',
        playedAt: '2026-10-04T12:00:00.000Z',
        achievement: 1005432,
        playlogDetail: {
          judgements: {
            tap: judgementRow(1),
            hold: judgementRow(2),
            slide: judgementRow(3),
            touch: null,
            break: judgementRow(4),
          },
          fast: null,
          late: null,
          maxCombo: null,
          maxSync: null,
        },
      },
      sheet,
    )
    expect(result.achievement).toBeCloseTo(100.5432)
    expect(result.judgements).toEqual(judgementRow(10))
    expect(result).toMatchObject({ id: '7', title: 'Song A', difficulty: DifficultyEnum.Expert, internalLevel: 12.7 })
  })

  it('keeps a play whose sheet is unknown, without a level', () => {
    const result = toPlayRow(
      { id: 8, sheetId: 'gone', playedAt: '2026-10-04T12:00:00.000Z', achievement: 900000, playlogDetail: null },
      null,
    )
    expect(result).toMatchObject({
      title: 'gone',
      songId: null,
      difficulty: null,
      internalLevel: null,
      judgements: null,
    })
  })
})

describe('matchesFilter', () => {
  it('passes everything by default, including plays of unknown sheets', () => {
    expect(matchesFilter(row(), DEFAULT_PLAY_FILTER)).toBe(true)
    expect(matchesFilter(row({ difficulty: null, internalLevel: null }), DEFAULT_PLAY_FILTER)).toBe(true)
  })

  it('filters by difficulty, minimum achievement and a title or artist search', () => {
    const expertOnly = { ...DEFAULT_PLAY_FILTER, difficulties: new Set([DifficultyEnum.Expert]) }
    expect(matchesFilter(row(), expertOnly)).toBe(false)
    expect(matchesFilter(row({ difficulty: null }), expertOnly)).toBe(false)
    expect(matchesFilter(row(), { ...DEFAULT_PLAY_FILTER, minAchievement: 99.5 })).toBe(false)
    expect(matchesFilter(row(), { ...DEFAULT_PLAY_FILTER, minAchievement: 99 })).toBe(true)
    expect(matchesFilter(row(), { ...DEFAULT_PLAY_FILTER, query: ' song a ' })).toBe(true)
    expect(matchesFilter(row(), { ...DEFAULT_PLAY_FILTER, query: 'ARTIST' })).toBe(true)
    expect(matchesFilter(row(), { ...DEFAULT_PLAY_FILTER, query: 'nothing' })).toBe(false)
    expect(matchesFilter(row({ artist: null }), { ...DEFAULT_PLAY_FILTER, query: 'artist' })).toBe(false)
    expect(matchesFilter(row(), { ...DEFAULT_PLAY_FILTER, difficulties: ALL_DIFFICULTIES })).toBe(true)
  })
})

describe('dailyPlayCounts', () => {
  it('counts plays per local calendar day, oldest first', () => {
    const counts = dailyPlayCounts([
      row({ id: '1', playedAt: new Date(2026, 9, 5, 0, 5).toISOString() }),
      row({ id: '2', playedAt: new Date(2026, 9, 4, 23, 55).toISOString() }),
      row({ id: '3', playedAt: new Date(2026, 9, 4, 1).toISOString() }),
    ])
    expect(counts).toEqual([
      { day: '2026-10-04', plays: 2 },
      { day: '2026-10-05', plays: 1 },
    ])
  })
})

describe('song panels', () => {
  const rows = [
    row({ id: '1', songId: 'a', title: 'A', achievement: 98 }),
    row({ id: '2', songId: 'a', title: 'A', difficulty: DifficultyEnum.Expert, achievement: 100.5 }),
    row({ id: '3', songId: 'b', title: 'B', achievement: 101 }),
    row({ id: '4', songId: null, sheetId: 'x', title: 'x', achievement: 70 }),
  ]

  it('ranks songs by plays, charts of one song together', () => {
    expect(mostPlayedSongs(rows).map((s) => [s.title, s.value])).toEqual([
      ['A', 2],
      ['B', 1],
      ['x', 1],
    ])
  })

  it('ranks songs by best achievement and keeps at most 15', () => {
    expect(highestAchievement(rows).map((s) => [s.title, s.value])).toEqual([
      ['B', 101],
      ['A', 100.5],
      ['x', 70],
    ])
    const many = Array.from({ length: 20 }, (_, i) => row({ id: String(i), songId: `s${i}`, title: `S${i}` }))
    expect(mostPlayedSongs(many)).toHaveLength(15)
    expect(highestAchievement(many)).toHaveLength(15)
  })
})

describe('judgementTotals', () => {
  it('adds up plays with detail and ignores plays without', () => {
    const totals = judgementTotals([
      row({ judgements: judgementRow(2) }),
      row({ judgements: { criticalPerfect: 1, perfect: 0, great: 0, good: 0, miss: 5 } }),
      row({ judgements: null }),
    ])
    expect(totals).toEqual({ criticalPerfect: 3, perfect: 2, great: 2, good: 2, miss: 7 })
  })
})

describe('difficultySummary', () => {
  it('summarizes each difficulty, empty ones included', () => {
    const summary = difficultySummary([
      row({ id: '1', songId: 'a', achievement: 90 }),
      row({ id: '2', songId: 'a', achievement: 100 }),
      row({ id: '3', songId: 'b', achievement: 95 }),
      row({ id: '4', difficulty: null }),
    ])
    expect(summary.map((s) => s.difficulty)).toEqual([
      DifficultyEnum.Basic,
      DifficultyEnum.Advanced,
      DifficultyEnum.Expert,
      DifficultyEnum.Master,
      DifficultyEnum.ReMaster,
    ])
    expect(summary[0]).toMatchObject({ plays: 0, averageAchievement: null, bestAchievement: null, uniqueSongs: 0 })
    expect(summary[3]).toMatchObject({ plays: 3, averageAchievement: 95, bestAchievement: 100, uniqueSongs: 2 })
  })
})

describe('levelScatter', () => {
  it('leaves out plays without a difficulty or an internal level', () => {
    const points = levelScatter([
      row({ id: '1' }),
      row({ id: '2', internalLevel: null }),
      row({ id: '3', difficulty: null }),
    ])
    expect(points.map((p) => p.id)).toEqual(['1'])
    expect(points[0]).toMatchObject({ internalLevel: 13.5, achievement: 99 })
  })
})