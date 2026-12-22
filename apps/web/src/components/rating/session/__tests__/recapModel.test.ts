import { DifficultyEnum, type ServerEnum, TypeEnum, VersionEnum } from '@gekichumai/dxdata'
import type { RatingRecommendation, SongCatalog, VersionedSheet } from '@gekichumai/maimai-domain'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { PlayEntry } from '@/components/rating/RatingCalculatorAddEntryForm'
import {
  buildSessionRecap,
  isNewBest,
  latestSession,
  pickNextTarget,
  recapHasNews,
  recapRevealsItself,
  RECENT_PLAY_LIMIT,
  SESSION_GAP_MS,
} from '../recapModel'

const sheet = (id: string, level: number, version = VersionEnum.BUDDiES): VersionedSheet =>
  ({
    id,
    songId: `song-${id}`,
    title: `Song ${id}`,
    type: TypeEnum.DX,
    difficulty: DifficultyEnum.Master,
    internalLevelValue: level,
    serverIds: ['jp', 'intl'] as ServerEnum[],
    version,
    identity: { songId: `song-${id}`, type: TypeEnum.DX, difficulty: DifficultyEnum.Master },
    isRatingEligible: true,
  }) as unknown as VersionedSheet

const SHEETS = [sheet('a', 13.5), sheet('b', 14.0), sheet('c', 14.5), sheet('d', 12.0), sheet('e', 13.0)]
const catalog = {
  version: VersionEnum.CiRCLEPLUS,
  sheets: SHEETS,
  getById: (id: string) => SHEETS.find((item) => item.id === id) ?? null,
} as unknown as SongCatalog

const play = (sheetId: string, achievementRate: number): PlayEntry => ({ sheetId, achievementRate })

const build = (previousEntries: PlayEntry[], nextEntries: PlayEntry[], recent?: { play: { timestamp?: string } }[]) =>
  buildSessionRecap({
    input: { previousEntries, nextEntries, recent },
    catalog,
    version: VersionEnum.CiRCLEPLUS,
    region: 'jp',
  })

describe('session recap', () => {
  it('reads the rating before and after and the charts the import raised or added', () => {
    const recap = build(
      [play('a', 99.5), play('b', 100.1), play('d', 97)],
      [play('a', 100.5), play('b', 100.1), play('d', 97), play('c', 98.2)],
    )
    expect(recap.ratingBefore).not.toBeNull()
    expect(recap.ratingAfter).toBeGreaterThan(recap.ratingBefore!)
    expect(recap.newBestCount).toBe(2)
    // The largest chart rating gain first: a new 14.5 at 98.2% beats 13.5 from 99.5% to 100.5%
    expect(recap.newBests.map((best) => best.sheet.id)).toEqual(['c', 'a'])
    expect(recap.newBests[1]?.before?.achievementRate).toBe(99.5)
    expect(recap.newBests[0]?.before).toBeNull()
  })

  it('has no before rating and no new bests on the first import', () => {
    const recap = build([], [play('a', 100.5), play('b', 99)])
    expect(recap.ratingBefore).toBeNull()
    expect(recap.ratingAfter).toBeGreaterThan(0)
    expect(recap.newBestCount).toBe(0)
    expect(recap.newBests).toEqual([])
  })

  it('reports no change when the import changed nothing', () => {
    const entries = [play('a', 100), play('b', 99)]
    const recap = build(entries, [...entries])
    expect(recap.ratingAfter).toBe(recap.ratingBefore)
    expect(recap.newBestCount).toBe(0)
  })

  it('has no session without recent plays (a file import)', () => {
    expect(build([play('a', 99)], [play('a', 100)]).session).toBeNull()
    expect(build([play('a', 99)], [play('a', 100)], [{ play: {} }]).session).toBeNull()
  })

  it('suggests one chart to try next', () => {
    const recap = build([play('a', 99)], [play('a', 99.6)])
    expect(recap.nextTarget).not.toBeNull()
  })
})

describe('new best', () => {
  const score = (achievementRate: number, dxScore: number | null = null, comboFlag: 'fc' | null = null) => ({
    achievementRate,
    comboFlag,
    syncFlag: null,
    dxScore,
  })

  it('is a new chart or a higher achievement, lamp or DX score', () => {
    expect(isNewBest(null, score(97))).toBe(true)
    expect(isNewBest(score(99), score(99.5))).toBe(true)
    expect(isNewBest(score(99), score(99, null, 'fc'))).toBe(true)
    expect(isNewBest(score(99, 2000), score(99, 2010))).toBe(true)
  })

  it('is not a DX score the save lacked, nothing new, or a mix of higher and lower', () => {
    expect(isNewBest(score(99), score(99, 2000))).toBe(false)
    expect(isNewBest(score(99, 2000), score(99, 2000))).toBe(false)
    expect(isNewBest(score(99, 2000), score(99.5, 1990))).toBe(false)
  })
})

describe('latest session', () => {
  const at = (iso: string) => ({ play: { timestamp: iso } })

  it('counts the newest plays up to the first gap of more than three hours', () => {
    const session = latestSession([
      at('2026-12-02T22:40:00+09:00'),
      at('2026-12-02T22:30:00+09:00'),
      at('2026-12-02T20:00:00+09:00'),
      // The afternoon session is another one: three and a half hours earlier
      at('2026-12-02T16:30:00+09:00'),
      at('2026-12-01T21:00:00+09:00'),
    ])
    expect(session).toEqual({ playCount: 3, atLeast: false, lastPlayedAt: Date.parse('2026-12-02T22:40:00+09:00') })
  })

  it('says "at least" when the session fills the recent page', () => {
    const start = Date.parse('2026-12-02T12:00:00Z')
    const recent = Array.from({ length: RECENT_PLAY_LIMIT }, (_, index) => ({
      play: { timestamp: new Date(start - index * (SESSION_GAP_MS / 10)).toISOString() },
    }))
    expect(latestSession(recent)).toMatchObject({ playCount: RECENT_PLAY_LIMIT, atLeast: true })
  })
})

describe('next target', () => {
  const item = (id: string, current: number | null, target: number, gain: number) =>
    ({ sheet: sheet(id, 14), currentAchievement: current, targetAchievement: target, gain }) as RatingRecommendation

  it('prefers a step within reach on a chart already played over a larger gain', () => {
    const picked = pickNextTarget([item('x', null, 97, 9), item('y', 96, 99, 6), item('z', 99.7, 100, 3)])
    expect(picked?.sheet.id).toBe('z')
  })

  it('falls back to the largest gain, and to nothing', () => {
    expect(pickNextTarget([item('x', null, 97, 9), item('y', 90, 97, 6)])?.sheet.id).toBe('x')
    expect(pickNextTarget([])).toBeNull()
  })
})
describe('whether a recap has news, and opens by itself', () => {
  const hasNews = (previousEntries: PlayEntry[], nextEntries: PlayEntry[]) =>
    recapHasNews({ input: { previousEntries, nextEntries }, catalog, version: VersionEnum.CiRCLEPLUS, region: 'jp' })

  it('has news with a new best: a chart raised or added', () => {
    expect(hasNews([play('a', 99.5)], [play('a', 100.5)])).toBe(true)
    expect(hasNews([play('a', 99.5)], [play('a', 99.5), play('b', 90)])).toBe(true)
    // A lamp is a best too, though the rating stays where it was
    expect(hasNews([play('a', 99.5)], [{ ...play('a', 99.5), comboFlag: 'fc' }])).toBe(true)
  })

  it('has news when the rating went up without a new best', () => {
    // A higher achievement on a lower lamp is no best (`isNewBest`), but the B50 total rises
    expect(hasNews([{ ...play('a', 99.5), comboFlag: 'fc' }], [{ ...play('a', 100.5), comboFlag: null }])).toBe(true)
  })

  it('has no news when nothing changed, a score went down, or on the first import', () => {
    const entries = [play('a', 100), play('b', 99)]
    expect(hasNews(entries, [...entries])).toBe(false)
    expect(hasNews([play('a', 100.5)], [play('a', 99)])).toBe(false)
    expect(hasNews([], [play('a', 100.5)])).toBe(false)
  })

  it("opens a manual import's recap always, and an automatic one's only with news", () => {
    const news = vi.fn(() => false)
    expect(recapRevealsItself('manual', news)).toBe(true)
    // A manual import does not pay for the check
    expect(news).not.toHaveBeenCalled()
    expect(recapRevealsItself('automatic', news)).toBe(false)
    expect(recapRevealsItself('automatic', () => true)).toBe(true)
  })
})