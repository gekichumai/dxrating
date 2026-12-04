import type { DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { compareDailyGuess } from '@gekichumai/maimai-domain'
import { describe, expect, it } from 'vitest'
import { dailyPuzzleHints, hasDailyPuzzleHints } from './dailyPuzzleHints'

const feedback = (overrides: Partial<DailyGuessFeedbackDto> = {}): DailyGuessFeedbackDto => ({
  songId: 'dsng_aaaaaaaaaa',
  solved: false,
  genre: { value: 'maimai', verdict: 'miss' },
  version: { value: 'FiNALE', verdict: 'miss', direction: null },
  bpm: { value: null, verdict: 'miss', direction: null },
  level: { value: null, internalLevel: null, verdict: 'miss', direction: null },
  artist: { value: 'Someone', verdict: 'miss' },
  ...overrides,
})

describe('dailyPuzzleHints', () => {
  it('knows nothing from misses without a direction', () => {
    const hints = dailyPuzzleHints([feedback()])
    expect(hints).toEqual({ genre: null, versions: null, bpm: null, level: null, artist: null })
    expect(hasDailyPuzzleHints(hints)).toBe(false)
  })

  it('reads near and miss with a direction as ranges, and narrows them across guesses', () => {
    const hints = dailyPuzzleHints([
      // Near and newer: one or two versions after Splash PLUS
      feedback({ version: { value: 'Splash PLUS', verdict: 'near', direction: 'higher' } }),
      // A miss and lower: more than 15 BPM below 257, so 241 at most
      feedback({ bpm: { value: 257, verdict: 'miss', direction: 'lower' } }),
      // Near and lower: 0.1 to 0.5 below 14.5
      feedback({ level: { value: '14', internalLevel: 14.5, verdict: 'near', direction: 'lower' } }),
      // A miss and higher: more than 0.5 above 13.3
      feedback({ level: { value: '13', internalLevel: 13.3, verdict: 'miss', direction: 'higher' } }),
    ])
    expect(hints.versions).toEqual(['UNiVERSE', 'UNiVERSE PLUS'])
    expect(hints.bpm).toEqual({ min: null, max: 241 })
    expect(hints.level).toEqual({ min: 14, max: 14.4, tables: ['14'] })
  })

  it('names a matched genre, artist and exact values', () => {
    const hints = dailyPuzzleHints([
      feedback({
        genre: { value: 'POPS＆アニメ', verdict: 'match' },
        bpm: { value: 180, verdict: 'match', direction: null },
        level: { value: '13+', internalLevel: 13.7, verdict: 'match', direction: null },
        artist: { value: 'Demo artist', verdict: 'match' },
      }),
    ])
    expect(hints).toMatchObject({
      genre: 'POPS＆アニメ',
      bpm: { min: 180, max: 180 },
      level: { min: 13.7, max: 13.7, tables: ['13+'] },
      artist: 'Demo artist',
    })
  })

  it('lists the 13 and 13+ tables for a range across 13.6', () => {
    const hints = dailyPuzzleHints([
      feedback({ level: { value: '13', internalLevel: 13.3, verdict: 'near', direction: 'higher' } }),
    ])
    expect(hints.level).toEqual({ min: 13.4, max: 13.8, tables: ['13+', '13'] })
  })

  it('never rules out the real answer, for any guess against any answer in the catalog', () => {
    const songs = catalogSnapshot.songs.filter((song) => song.bpm && song.category !== '宴会場')
    const pick = (seed: number) => songs[(seed * 7919) % songs.length]!
    for (let round = 0; round < 200; round++) {
      const answer = pick(round)
      const guesses = [1, 2, 3, 4, 5].map((offset) => compareDailyGuess(pick(round * 31 + offset), answer))
      const hints = dailyPuzzleHints(guesses)
      const truth = compareDailyGuess(answer, answer)
      if (hints.versions) expect(hints.versions).toContain(truth.version.value)
      if (hints.bpm && truth.bpm.value !== null) {
        expect(truth.bpm.value).toBeGreaterThanOrEqual(hints.bpm.min ?? -Infinity)
        expect(truth.bpm.value).toBeLessThanOrEqual(hints.bpm.max ?? Infinity)
      }
      if (hints.level && truth.level.internalLevel !== null) {
        expect(truth.level.internalLevel).toBeGreaterThanOrEqual(hints.level.min)
        expect(truth.level.internalLevel).toBeLessThanOrEqual(hints.level.max)
      }
      if (hints.genre) expect(hints.genre).toBe(truth.genre.value)
      if (hints.artist) expect(hints.artist).toBe(truth.artist.value)
    }
  })
})