import {
  CHART_PUZZLE_IMAGE_PATH_PREFIX,
  type ChartPuzzleAnswerDto,
  type ChartPuzzleHintsDto,
  type ChartPuzzleStageDto,
  type ChartPuzzleThemeDto,
  type DailyGuessFeedbackDto,
} from '@gekichumai/api-contract'
import { browserStorage } from '@/utils/persisted'
import { type DailyPuzzleEntry, readDailyPuzzleEntry } from './dailyPuzzleEntry'
import { type DailyPuzzleStreak } from './dailyPuzzleState'

/**
 * Device-local state for the daily chart puzzle (gekichumai/meta#144).
 * Stored independently from the daily song puzzle (`dxrating-daily-puzzle`) so each mode keeps its own board & streak.
 */
export const CHART_PUZZLE_STORAGE_KEY = 'dxrating-chart-puzzle'

export const CHART_PUZZLE_HASHTAG = '#DXRatingChart'

/** The web's switch for the chart puzzle (`VITE_CHART_PUZZLE_ENABLED`, set at build time) */
export const isChartPuzzleEnabled = (): boolean => import.meta.env.VITE_CHART_PUZZLE_ENABLED === 'true'

export const chartPuzzleShareUrl = (source: 'chart_share' | 'x'): string =>
  `https://dxrating.net/daily/chart?utm_source=${source}&utm_medium=share&utm_campaign=chart_puzzle`

export const CHART_PUZZLE_SHARE_URL = chartPuzzleShareUrl('chart_share')
export const CHART_PUZZLE_X_SHARE_URL = chartPuzzleShareUrl('x')

/** Public credential-free PNG excerpt URL; load via `<img src={...} crossOrigin="anonymous" />` */
export const chartPuzzleImageUrl = (
  puzzleNumber: number,
  stage: ChartPuzzleStageDto,
  theme: ChartPuzzleThemeDto,
  backendUrl: string = import.meta.env.VITE_BACKEND_URL ?? '',
): string => `${backendUrl.replace(/\/+$/, '')}${CHART_PUZZLE_IMAGE_PATH_PREFIX}${puzzleNumber}/${stage}/${theme}`

export const readChartPuzzleEntry = (search: string): DailyPuzzleEntry => {
  const base = readDailyPuzzleEntry(search)
  if (base !== 'direct') return base
  const params = new URLSearchParams(search)
  const source = params.get('utm_source')
  const shared = source === 'chart_share' || source === 'x' || params.get('utm_campaign') === 'chart_puzzle'
  if (shared && params.get('utm_medium') === 'share') return 'share'
  return 'direct'
}

export interface ChartPuzzleGame {
  guesses: DailyGuessFeedbackDto[]
  hints: ChartPuzzleHintsDto
  answer: ChartPuzzleAnswerDto | null
  usedWide: boolean
}

export interface ChartPuzzleState {
  v: 1
  games: Record<string, ChartPuzzleGame>
  streak: DailyPuzzleStreak
}

const KEPT_GAMES = 7

export const emptyChartPuzzleHints = (): ChartPuzzleHintsDto => ({
  wideAvailable: false,
  sheet: null,
  song: null,
})

export const emptyChartPuzzleGame = (): ChartPuzzleGame => ({
  guesses: [],
  hints: emptyChartPuzzleHints(),
  answer: null,
  usedWide: false,
})

export const emptyChartPuzzleState = (): ChartPuzzleState => ({
  v: 1,
  games: {},
  streak: { current: 0, best: 0, lastSolved: null },
})

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

export function readChartPuzzleState(storage: StorageLike | null = browserStorage('local')): ChartPuzzleState {
  try {
    const raw = storage?.getItem(CHART_PUZZLE_STORAGE_KEY)
    if (!raw) return emptyChartPuzzleState()
    const parsed = JSON.parse(raw) as Partial<ChartPuzzleState> | null
    if (parsed?.v !== 1 || typeof parsed.games !== 'object' || typeof parsed.streak?.current !== 'number') {
      return emptyChartPuzzleState()
    }
    const normalizedGames: Record<string, ChartPuzzleGame> = {}
    for (const [key, value] of Object.entries(parsed.games ?? {})) {
      if (!value || !Array.isArray(value.guesses)) continue
      normalizedGames[key] = {
        guesses: value.guesses,
        hints: value.hints ?? emptyChartPuzzleHints(),
        answer: value.answer ?? null,
        usedWide: Boolean(value.usedWide),
      }
    }
    return { v: 1, games: normalizedGames, streak: parsed.streak }
  } catch {
    return emptyChartPuzzleState()
  }
}

export function writeChartPuzzleState(
  state: ChartPuzzleState,
  storage: StorageLike | null = browserStorage('local'),
): boolean {
  try {
    if (!storage) return false
    storage.setItem(CHART_PUZZLE_STORAGE_KEY, JSON.stringify(state))
    return true
  } catch {
    // Private mode or full quota: simply do not persist
    return false
  }
}

/**
 * Reconciles in-memory state with storage before applying an update: prefers storage when another tab advanced or
 * finished the puzzle, and falls back to `inMemory` when storage writes are blocked so the game never stalls.
 */
export function latestChartPuzzleState(
  inMemory: ChartPuzzleState,
  puzzleNumber: number,
  storage: StorageLike | null = browserStorage('local'),
): ChartPuzzleState {
  const stored = readChartPuzzleState(storage)
  const storedGame = stored.games[puzzleNumber]
  const memoryGame = inMemory.games[puzzleNumber]
  if (!storedGame) return inMemory
  if (!memoryGame) return stored
  if (storedGame.answer !== null && memoryGame.answer === null) return stored
  if (memoryGame.answer !== null && storedGame.answer === null) return inMemory
  return storedGame.guesses.length >= memoryGame.guesses.length ? stored : inMemory
}

export function withChartGuess(
  state: ChartPuzzleState,
  puzzleNumber: number,
  feedback: DailyGuessFeedbackDto,
  hints: ChartPuzzleHintsDto,
  answer: ChartPuzzleAnswerDto | null,
): ChartPuzzleState {
  const game = state.games[puzzleNumber] ?? emptyChartPuzzleGame()
  // Keep stored completions terminal so a stale tab cannot append guesses or clear the answer
  if (game.answer !== null) return state
  const games: Record<string, ChartPuzzleGame> = {}
  for (const [number, kept] of Object.entries(state.games)) {
    if (Number(number) > puzzleNumber - KEPT_GAMES) games[number] = kept
  }
  const mergedHints: ChartPuzzleHintsDto = {
    wideAvailable: game.hints.wideAvailable || hints.wideAvailable,
    sheet: hints.sheet ?? game.hints.sheet,
    song: hints.song ?? game.hints.song,
  }
  games[puzzleNumber] = {
    guesses: [...game.guesses, feedback],
    hints: mergedHints,
    answer,
    usedWide: game.usedWide || (!game.hints.wideAvailable && mergedHints.wideAvailable),
  }

  if (answer === null) return { ...state, games }

  const { streak } = state
  let next: DailyPuzzleStreak
  if (!feedback.solved) {
    next = { ...streak, current: 0 }
  } else if (streak.lastSolved === puzzleNumber) {
    next = streak
  } else {
    const current = streak.lastSolved === puzzleNumber - 1 ? streak.current + 1 : 1
    next = { current, best: Math.max(streak.best, current), lastSolved: puzzleNumber }
  }
  return { ...state, games, streak: next }
}

export function markChartUsedWide(state: ChartPuzzleState, puzzleNumber: number): ChartPuzzleState {
  const game = state.games[puzzleNumber]
  if (!game || game.usedWide) return state
  return {
    ...state,
    games: {
      ...state.games,
      [puzzleNumber]: { ...game, usedWide: true },
    },
  }
}

const SQUARES = { match: '🟩', near: '🟨', miss: '⬛' } as const

/**
 * Spoiler-free share text: puzzle number, guess count, and emoji rows (never names any song or chart).
 */
export function chartPuzzleShareText({
  title,
  puzzleNumber,
  game,
  maxGuesses,
  url,
  hashtag,
}: {
  title: string
  puzzleNumber: number
  game: ChartPuzzleGame
  maxGuesses: number
  url: string
  hashtag?: string
}): string {
  const solved = game.guesses.at(-1)?.solved === true
  const score = `${solved ? game.guesses.length : 'X'}/${maxGuesses}`
  const rows = game.guesses.map((guess) =>
    [guess.genre, guess.version, guess.bpm, guess.level, guess.artist].map((clue) => SQUARES[clue.verdict]).join(''),
  )
  return [`${title} #${puzzleNumber} ${score}`, ...rows, ...(hashtag ? [hashtag] : []), url].join('\n')
}

const VIEW_SESSION_KEY_PREFIX = 'dxrating-chart-puzzle-viewed:'
const viewedInMemory = new Set<number>()

export const claimChartPuzzleView = (number: number, storage: Storage | null = browserStorage('session')): boolean => {
  try {
    if (!storage) throw new Error('sessionStorage is unavailable')
    const key = VIEW_SESSION_KEY_PREFIX + number
    if (storage.getItem(key) !== null) return false
    storage.setItem(key, '1')
    return true
  } catch {
    if (viewedInMemory.has(number)) return false
    viewedInMemory.add(number)
    return true
  }
}

export const resetChartPuzzleViewsForTests = () => {
  viewedInMemory.clear()
}