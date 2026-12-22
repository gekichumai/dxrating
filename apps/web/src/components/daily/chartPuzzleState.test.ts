import type { ChartPuzzleAnswerDto, ChartPuzzleHintsDto, DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import { describe, expect, it } from 'vite-plus/test'
import {
  CHART_PUZZLE_HASHTAG,
  CHART_PUZZLE_SHARE_URL,
  CHART_PUZZLE_STORAGE_KEY,
  chartPuzzleShareText,
  emptyChartPuzzleHints,
  emptyChartPuzzleState,
  latestChartPuzzleState,
  markChartUsedWide,
  readChartPuzzleEntry,
  readChartPuzzleState,
  withChartGuess,
  writeChartPuzzleState,
} from './chartPuzzleState'
import { currentStreak } from './dailyPuzzleState'

const makeFeedback = (songId: string, solved: boolean): DailyGuessFeedbackDto => ({
  songId,
  solved,
  genre: { value: 'maimai', verdict: solved ? 'match' : 'miss' },
  version: { value: 'FESTiVAL', verdict: solved ? 'match' : 'near', direction: solved ? null : 'higher' },
  bpm: { value: 180, verdict: solved ? 'match' : 'near', direction: solved ? null : 'lower' },
  level: { value: '13+', internalLevel: 13.7, verdict: solved ? 'match' : 'miss', direction: solved ? null : 'higher' },
  artist: { value: 'Synth Artist', verdict: solved ? 'match' : 'miss' },
})

const memoryStorage = () => {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

describe('chartPuzzleState', () => {
  it('persists independently under dxrating-chart-puzzle and keeps at most 7 recent puzzles', () => {
    const storage = memoryStorage()
    let state = emptyChartPuzzleState()
    const answer: ChartPuzzleAnswerDto = { songId: 'dsng_synth00001', type: 'dx', difficulty: 'master', level: '13+' }
    for (let n = 1; n <= 10; n++) {
      state = withChartGuess(state, n, makeFeedback('dsng_synth00001', true), emptyChartPuzzleHints(), answer)
    }
    writeChartPuzzleState(state, storage)
    expect(storage.getItem(CHART_PUZZLE_STORAGE_KEY)).not.toBeNull()

    const reloaded = readChartPuzzleState(storage)
    expect(
      Object.keys(reloaded.games)
        .map(Number)
        .sort((a, b) => a - b),
    ).toEqual([4, 5, 6, 7, 8, 9, 10])
    expect(currentStreak(reloaded.streak, 10)).toBe(10)
    expect(reloaded.streak.best).toBe(10)
    // Missing a day resets the active streak
    expect(currentStreak(reloaded.streak, 12)).toBe(0)
  })

  it('tracks progressive hints, usedWide, and streak reset on loss', () => {
    let state = emptyChartPuzzleState()
    const hints2: ChartPuzzleHintsDto = { wideAvailable: true, sheet: null, song: null }
    const hints4: ChartPuzzleHintsDto = { wideAvailable: true, sheet: { type: 'dx', level: '14' }, song: null }
    const hints6: ChartPuzzleHintsDto = {
      wideAvailable: true,
      sheet: { type: 'dx', level: '14' },
      song: { genre: 'maimai', bpmBand: '180–199' },
    }
    const answer: ChartPuzzleAnswerDto = { songId: 'dsng_synth00002', type: 'dx', difficulty: 'master', level: '14' }

    state = withChartGuess(state, 5, makeFeedback('dsng_synth00001', false), emptyChartPuzzleHints(), null)
    expect(state.games[5]?.usedWide).toBe(false)

    state = withChartGuess(state, 5, makeFeedback('dsng_synth00003', false), hints2, null)
    expect(state.games[5]?.hints.wideAvailable).toBe(true)
    expect(state.games[5]?.usedWide).toBe(true)

    state = withChartGuess(state, 5, makeFeedback('dsng_synth00004', false), hints4, null)
    expect(state.games[5]?.hints.sheet).toEqual({ type: 'dx', level: '14' })

    state = withChartGuess(state, 5, makeFeedback('dsng_synth00005', false), hints6, answer)
    expect(state.games[5]?.hints.song).toEqual({ genre: 'maimai', bpmBand: '180–199' })
    expect(state.streak.current).toBe(0)

    const marked = markChartUsedWide(state, 5)
    expect(marked).toBe(state)
  })

  it('produces spoiler-free share text and detects chart share entries', () => {
    let state = emptyChartPuzzleState()
    state = withChartGuess(state, 12, makeFeedback('dsng_synth00001', false), emptyChartPuzzleHints(), null)
    state = withChartGuess(state, 12, makeFeedback('dsng_synth00002', true), emptyChartPuzzleHints(), {
      songId: 'dsng_synth00002',
      type: 'std',
      difficulty: 'master',
      level: '13',
    })

    const text = chartPuzzleShareText({
      title: 'DXRating Daily chart puzzle',
      puzzleNumber: 12,
      game: state.games[12]!,
      maxGuesses: 8,
      url: CHART_PUZZLE_SHARE_URL,
      hashtag: CHART_PUZZLE_HASHTAG,
    })

    expect(text.split('\n')).toEqual([
      'DXRating Daily chart puzzle #12 2/8',
      '⬛🟨🟨⬛⬛',
      '🟩🟩🟩🟩🟩',
      '#DXRatingChart',
      CHART_PUZZLE_SHARE_URL,
    ])
    for (const spoiler of ['dsng_', 'Synth Artist', 'FESTiVAL', 'maimai']) {
      expect(text).not.toContain(spoiler)
    }

    expect(readChartPuzzleEntry('?utm_source=chart_share&utm_medium=share&utm_campaign=chart_puzzle')).toBe('share')
    expect(readChartPuzzleEntry('?from=home')).toBe('home')
    expect(readChartPuzzleEntry('')).toBe('direct')
  })

  it('keeps stored completions terminal and preserves in-memory progress when storage writes fail', () => {
    const answer: ChartPuzzleAnswerDto = { songId: 'dsng_synth00001', type: 'dx', difficulty: 'master', level: '13+' }
    const finished = withChartGuess(
      emptyChartPuzzleState(),
      12,
      makeFeedback('dsng_synth00001', true),
      emptyChartPuzzleHints(),
      answer,
    )
    // A stale tab submitting a non-terminal guess must not overwrite the finished puzzle
    const afterStale = withChartGuess(
      finished,
      12,
      makeFeedback('dsng_synth00002', false),
      emptyChartPuzzleHints(),
      null,
    )
    expect(afterStale).toBe(finished)
    expect(afterStale.games[12]?.answer).toEqual(answer)
    expect(afterStale.games[12]?.guesses).toHaveLength(1)

    // When storage writes throw (private mode / quota full), latestChartPuzzleState keeps the in-memory board
    const readOnlyStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    const inMemory = withChartGuess(
      emptyChartPuzzleState(),
      12,
      makeFeedback('dsng_synth00002', false),
      emptyChartPuzzleHints(),
      null,
    )
    expect(writeChartPuzzleState(inMemory, readOnlyStorage)).toBe(false)
    const reconciled = latestChartPuzzleState(inMemory, 12, readOnlyStorage)
    expect(reconciled.games[12]?.guesses).toHaveLength(1)
  })
})