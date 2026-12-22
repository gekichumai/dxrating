import type { Song } from '@gekichumai/dxdata'
import { describe, expect, it } from 'vite-plus/test'
import {
  compareDailyGuess,
  dailyPuzzleDate,
  dailyPuzzleNumberAt,
  dailyPuzzleStartsAt,
  isDailyAnswerCandidate,
  isGuessableSong,
  pickDailyAnswer,
} from '../daily-puzzle'

type SheetOverrides = Partial<Song['sheets'][number]>

const sheet = (overrides: SheetOverrides = {}): Song['sheets'][number] => ({
  id: 'dsht_23456789ab',
  type: 'dx',
  difficulty: 'master',
  level: '13+',
  internalLevelValue: 13.7,
  noteCounts: {},
  serverIds: ['jp', 'intl', 'usa', 'cn'],
  isSpecial: false,
  version: 'FESTiVAL',
  releaseDate: '2022-09-15',
  ...overrides,
})

const song = (id: string, overrides: Partial<Song> = {}, sheets: SheetOverrides[] = [{}]): Song => ({
  id,
  category: 'maimai',
  title: `Song ${id}`,
  artist: 'Artist A',
  bpm: 180,
  imageName: 'cover',
  version: 'FESTiVAL',
  isNew: false,
  isLocked: false,
  searchAcronyms: [],
  sheets: sheets.map((overrides) => sheet(overrides)),
  ...overrides,
})

describe('puzzle number and date', () => {
  it('starts puzzle #1 on 2026-12-01 at 00:00 UTC+8', () => {
    expect(dailyPuzzleNumberAt(Date.parse('2026-11-30T16:00:00Z'))).toBe(1)
    expect(dailyPuzzleNumberAt(Date.parse('2026-11-30T15:59:59.999Z'))).toBe(0)
    expect(dailyPuzzleDate(1)).toBe('2026-12-01')
    expect(dailyPuzzleStartsAt(1)).toBe(Date.parse('2026-11-30T16:00:00Z'))
  })

  it('resets at 00:00 UTC+8, which is 01:00 in Japan', () => {
    expect(dailyPuzzleNumberAt(Date.parse('2026-12-03T23:59:00+08:00'))).toBe(3)
    expect(dailyPuzzleNumberAt(Date.parse('2026-12-04T00:00:00+08:00'))).toBe(4)
    expect(dailyPuzzleNumberAt(Date.parse('2026-12-04T00:59:00+09:00'))).toBe(3)
    expect(dailyPuzzleNumberAt(Date.parse('2026-12-04T01:00:00+09:00'))).toBe(4)
  })

  it('maps numbers and dates both ways across months and years', () => {
    for (const number of [1, 31, 32, 365, 366, 1000]) {
      const startsAt = dailyPuzzleStartsAt(number)
      expect(dailyPuzzleNumberAt(startsAt)).toBe(number)
      expect(dailyPuzzleNumberAt(startsAt - 1)).toBe(number - 1)
      expect(dailyPuzzleDate(number)).toBe(new Date(startsAt + 8 * 3_600_000).toISOString().slice(0, 10))
    }
    expect(dailyPuzzleDate(32)).toBe('2027-01-01')
  })
})

describe('answer pool', () => {
  it('leaves out Utage songs, songs without a BPM and charts missing from a server', () => {
    expect(isDailyAnswerCandidate(song('a'), '2026-12-01')).toBe(true)
    expect(isDailyAnswerCandidate(song('b', { category: '宴会場' }), '2026-12-01')).toBe(false)
    expect(
      isDailyAnswerCandidate(song('c', {}, [{ type: 'utage', difficulty: '【宴】' as never }]), '2026-12-01'),
    ).toBe(false)
    expect(isDailyAnswerCandidate(song('d', { bpm: undefined }), '2026-12-01')).toBe(false)
    expect(isDailyAnswerCandidate(song('e', {}, [{ serverIds: ['jp', 'intl'] }]), '2026-12-01')).toBe(false)
    expect(isGuessableSong(song('e', {}, [{ serverIds: ['jp'] }]))).toBe(true)
  })

  it('takes a song from the day after its release, so the songs a game update adds stay out of the running puzzle', () => {
    const fresh = song('f', {}, [{ releaseDate: '2026-12-03' }])
    expect(isDailyAnswerCandidate(fresh, '2026-12-03')).toBe(false)
    expect(isDailyAnswerCandidate(fresh, '2026-12-04')).toBe(true)
  })

  it('picks the lowest-ranked candidate, and adding a song changes the answer only if it outranks it', () => {
    const rank = (n: number, id: string) => `${id === `s${n}` ? '0' : '1'}:${id}`
    const songs = [song('s1'), song('s2'), song('s3')]
    expect(pickDailyAnswer(songs, 2, rank)?.id).toBe('s2')
    expect(pickDailyAnswer([...songs, song('s9')], 2, rank)?.id).toBe('s2')
    expect(pickDailyAnswer([song('s1'), song('s3')], 2, rank)?.id).toBe('s1')
    expect(pickDailyAnswer([], 2, rank)).toBeUndefined()
  })
})

describe('guess feedback', () => {
  const answer = song('answer', { category: 'maimai', artist: 'Artist A', bpm: 180, version: 'FESTiVAL' }, [
    { internalLevelValue: 13.7, level: '13+' },
  ])

  it('matches every clue for the answer itself', () => {
    expect(compareDailyGuess(answer, answer)).toEqual({
      songId: 'answer',
      solved: true,
      genre: { value: 'maimai', verdict: 'match' },
      version: { value: 'FESTiVAL', verdict: 'match', direction: null },
      bpm: { value: 180, verdict: 'match', direction: null },
      level: { value: '13+', internalLevel: 13.7, verdict: 'match', direction: null },
      artist: { value: 'Artist A', verdict: 'match' },
    })
  })

  it('says near and which way for close ordered clues', () => {
    const guess = song('guess', { category: '東方Project', artist: 'artist a', bpm: 170, version: 'UNiVERSE PLUS' }, [
      { internalLevelValue: 13.2, level: '13' },
      { internalLevelValue: 12.5, difficulty: 'expert' },
    ])
    const feedback = compareDailyGuess(guess, answer)
    expect(feedback.solved).toBe(false)
    expect(feedback.genre.verdict).toBe('miss')
    expect(feedback.version).toEqual({ value: 'UNiVERSE PLUS', verdict: 'near', direction: 'higher' })
    expect(feedback.bpm).toEqual({ value: 170, verdict: 'near', direction: 'higher' })
    // 13.7 - 13.2 is 0.5 exactly, not 0.4999…
    expect(feedback.level).toEqual({ value: '13', internalLevel: 13.2, verdict: 'near', direction: 'higher' })
    expect(feedback.artist.verdict).toBe('match')
  })

  it('compares the hardest MASTER chart and misses far values', () => {
    const guess = song('guess', { bpm: 250, version: 'maimai' }, [
      { type: 'std', internalLevelValue: 12.0 },
      { type: 'dx', internalLevelValue: 14.6, level: '14+' },
      { difficulty: 'remaster', internalLevelValue: 15.0 },
    ])
    const feedback = compareDailyGuess(guess, answer)
    expect(feedback.version).toEqual({ value: 'maimai', verdict: 'miss', direction: 'higher' })
    expect(feedback.bpm).toEqual({ value: 250, verdict: 'miss', direction: 'lower' })
    expect(feedback.level).toEqual({ value: '14+', internalLevel: 14.6, verdict: 'miss', direction: 'lower' })
  })

  it('carries only the guessed song, never a value of the answer', () => {
    const guess = song('guess', { title: 'Guess', artist: 'Someone Else', bpm: 120, version: 'maimai' }, [
      { level: '12', internalLevelValue: 12.4 },
    ])
    const serialized = JSON.stringify(compareDailyGuess(guess, answer))
    for (const secret of [answer.id, answer.title, answer.artist, 'FESTiVAL', '13+', '13.7', '180']) {
      expect(serialized).not.toContain(secret)
    }
  })
})