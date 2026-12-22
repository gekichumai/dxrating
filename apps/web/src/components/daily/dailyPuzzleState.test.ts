import type { DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import { describe, expect, it } from 'vite-plus/test'
import {
  currentStreak,
  DAILY_PUZZLE_STORAGE_KEY,
  dailyPuzzleShareText,
  emptyDailyPuzzleState,
  readDailyPuzzleState,
  withGuess,
  writeDailyPuzzleState,
  xPostIntentUrl,
} from './dailyPuzzleState'

const feedback = (
  songId: string,
  solved: boolean,
  verdict: 'match' | 'near' | 'miss' = 'miss',
): DailyGuessFeedbackDto => ({
  songId,
  solved,
  genre: { value: 'maimai', verdict: solved ? 'match' : verdict },
  version: { value: 'FESTiVAL', verdict: solved ? 'match' : 'near', direction: solved ? null : 'higher' },
  bpm: { value: 180, verdict: solved ? 'match' : 'miss', direction: solved ? null : 'lower' },
  level: { value: '13+', internalLevel: 13.7, verdict: solved ? 'match' : verdict, direction: null },
  artist: { value: 'Secret Artist', verdict: solved ? 'match' : 'miss' },
})

const memoryStorage = () => {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

describe('daily puzzle streak', () => {
  it('counts consecutive solved puzzles and keeps the best', () => {
    let state = emptyDailyPuzzleState()
    state = withGuess(state, 10, feedback('dsng_a', true), 'dsng_a')
    state = withGuess(state, 11, feedback('dsng_b', false), null)
    expect(state.streak.current).toBe(1)
    state = withGuess(state, 11, feedback('dsng_c', true), 'dsng_c')
    expect(state.streak).toEqual({ current: 2, best: 2, lastSolved: 11 })
    expect(state.games[11]?.guesses).toHaveLength(2)
  })

  it('resets on a failed puzzle and after a missed day', () => {
    let state = withGuess(emptyDailyPuzzleState(), 10, feedback('dsng_a', true), 'dsng_a')
    state = withGuess(state, 11, feedback('dsng_b', true), 'dsng_b')
    expect(currentStreak(state.streak, 12)).toBe(2)
    expect(currentStreak(state.streak, 13)).toBe(0)
    state = withGuess(state, 12, feedback('dsng_c', false), 'dsng_d')
    expect(state.streak).toEqual({ current: 0, best: 2, lastSolved: 11 })
    state = withGuess(state, 14, feedback('dsng_e', true), 'dsng_e')
    expect(state.streak).toEqual({ current: 1, best: 2, lastSolved: 14 })
  })

  it('keeps only the last week of boards', () => {
    let state = emptyDailyPuzzleState()
    for (let number = 1; number <= 10; number++) state = withGuess(state, number, feedback('dsng_a', true), 'dsng_a')
    expect(Object.keys(state.games).map(Number)).toEqual([4, 5, 6, 7, 8, 9, 10])
  })
})

describe('daily puzzle storage', () => {
  it('round-trips the state', () => {
    const storage = memoryStorage()
    const state = withGuess(emptyDailyPuzzleState(), 3, feedback('dsng_a', true), 'dsng_a')
    writeDailyPuzzleState(state, storage)
    expect(readDailyPuzzleState(storage)).toEqual(state)
  })

  it('falls back to an empty state when storage is unreadable, corrupt or throws', () => {
    const throwing = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(readDailyPuzzleState(throwing)).toEqual(emptyDailyPuzzleState())
    expect(() => writeDailyPuzzleState(emptyDailyPuzzleState(), throwing)).not.toThrow()
    expect(readDailyPuzzleState(null)).toEqual(emptyDailyPuzzleState())
    const corrupt = memoryStorage()
    corrupt.setItem(DAILY_PUZZLE_STORAGE_KEY, '{"v":1,"games":')
    expect(readDailyPuzzleState(corrupt)).toEqual(emptyDailyPuzzleState())
    corrupt.setItem(DAILY_PUZZLE_STORAGE_KEY, '{"v":2}')
    expect(readDailyPuzzleState(corrupt)).toEqual(emptyDailyPuzzleState())
  })
})

describe('daily puzzle share text', () => {
  const game = {
    guesses: [feedback('dsng_a', false), feedback('dsng_b', false, 'near'), feedback('dsng_c', true)],
    answerSongId: 'dsng_c',
  }

  it('shows the score, one row of squares per guess and the link', () => {
    expect(
      dailyPuzzleShareText({
        title: 'DXRating Daily song puzzle',
        puzzleNumber: 42,
        game,
        maxGuesses: 8,
        url: 'https://dxrating.net/daily',
      }),
    ).toBe(
      [
        'DXRating Daily song puzzle #42 3/8',
        '⬛🟨⬛⬛⬛',
        '🟨🟨⬛🟨⬛',
        '🟩🟩🟩🟩🟩',
        'https://dxrating.net/daily',
      ].join('\n'),
    )
  })

  it('puts a hashtag on its own line before the link', () => {
    const text = dailyPuzzleShareText({
      title: 'T',
      puzzleNumber: 1,
      game,
      maxGuesses: 8,
      url: 'https://dxrating.net/daily?utm_source=x',
      hashtag: '#DXRatingDaily',
    })
    expect(text.split('\n').slice(-2)).toEqual(['#DXRatingDaily', 'https://dxrating.net/daily?utm_source=x'])
  })

  it('opens X’s composer with the whole text', () => {
    const text = 'T #1 3/8\n🟩🟩🟩🟩🟩\n#DXRatingDaily\nhttps://dxrating.net/daily?utm_source=x&utm_medium=share'
    const url = new URL(xPostIntentUrl(text))
    expect(url.origin + url.pathname).toBe('https://x.com/intent/post')
    expect(url.searchParams.get('text')).toBe(text)
    expect([...url.searchParams.keys()]).toEqual(['text'])
  })

  it('scores a failed puzzle as X and names no song, artist or value', () => {
    const failed = { guesses: [feedback('dsng_a', false)], answerSongId: 'dsng_z' }
    const text = dailyPuzzleShareText({ title: 'T', puzzleNumber: 1, game: failed, maxGuesses: 8, url: 'u' })
    expect(text.split('\n')[0]).toBe('T #1 X/8')
    for (const spoiler of ['dsng_', 'Secret Artist', 'FESTiVAL', '13+', '180', 'maimai']) {
      expect(text).not.toContain(spoiler)
    }
  })
})