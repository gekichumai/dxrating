import type { DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import { browserStorage } from '@/utils/persisted'

/**
 * What this device remembers of the daily song puzzle: the guesses of recent puzzles, so a reload keeps the board,
 * and the streak. Stored in localStorage only; private mode or a full quota just forgets it.
 */
export const DAILY_PUZZLE_STORAGE_KEY = 'dxrating-daily-puzzle'

export interface DailyPuzzleGame {
  guesses: DailyGuessFeedbackDto[]
  /** Set once the puzzle is over: solved or out of guesses */
  answerSongId: string | null
}

export interface DailyPuzzleStreak {
  /** Puzzles solved in a row, ending with `lastSolved` */
  current: number
  best: number
  lastSolved: number | null
}

export interface DailyPuzzleState {
  v: 1
  games: Record<string, DailyPuzzleGame>
  streak: DailyPuzzleStreak
}

/** Games older than this many puzzles are dropped from storage */
const KEPT_GAMES = 7

export const emptyDailyPuzzleState = (): DailyPuzzleState => ({
  v: 1,
  games: {},
  streak: { current: 0, best: 0, lastSolved: null },
})

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

export function readDailyPuzzleState(storage: StorageLike | null = browserStorage('local')): DailyPuzzleState {
  try {
    const raw = storage?.getItem(DAILY_PUZZLE_STORAGE_KEY)
    if (!raw) return emptyDailyPuzzleState()
    const parsed = JSON.parse(raw) as Partial<DailyPuzzleState> | null
    if (parsed?.v !== 1 || typeof parsed.games !== 'object' || typeof parsed.streak?.current !== 'number') {
      return emptyDailyPuzzleState()
    }
    return { v: 1, games: parsed.games ?? {}, streak: parsed.streak }
  } catch {
    return emptyDailyPuzzleState()
  }
}

export function writeDailyPuzzleState(
  state: DailyPuzzleState,
  storage: StorageLike | null = browserStorage('local'),
): void {
  try {
    storage?.setItem(DAILY_PUZZLE_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Private mode or a full quota: the board and the streak are simply not remembered
  }
}

/** The state after a guess; a guess that ends the puzzle also updates the streak */
export function withGuess(
  state: DailyPuzzleState,
  puzzleNumber: number,
  feedback: DailyGuessFeedbackDto,
  answerSongId: string | null,
): DailyPuzzleState {
  const game = state.games[puzzleNumber] ?? { guesses: [], answerSongId: null }
  const games: Record<string, DailyPuzzleGame> = {}
  for (const [number, kept] of Object.entries(state.games)) {
    if (Number(number) > puzzleNumber - KEPT_GAMES) games[number] = kept
  }
  games[puzzleNumber] = { guesses: [...game.guesses, feedback], answerSongId }
  if (answerSongId === null) return { ...state, games }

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

/** The streak as of today's puzzle: a day without a solve, before today, breaks it */
export function currentStreak(streak: DailyPuzzleStreak, todayNumber: number): number {
  if (streak.lastSolved === null || streak.lastSolved < todayNumber - 1) return 0
  return streak.current
}

const SQUARES = { match: '🟩', near: '🟨', miss: '⬛' } as const

/**
 * The text a player shares: the puzzle number, the guess count and one row of squares per guess (genre, version, BPM,
 * level, artist). It names no song, so pasting it in a group spoils nothing. A post to X adds a hashtag on its own line
 * before the link.
 */
export function dailyPuzzleShareText({
  title,
  puzzleNumber,
  game,
  maxGuesses,
  url,
  hashtag,
}: {
  title: string
  puzzleNumber: number
  game: DailyPuzzleGame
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

/** X's post composer, filled with a text (link and hashtag included); nothing is posted until the player does */
export function xPostIntentUrl(text: string): string {
  return `https://x.com/intent/post?${new URLSearchParams({ text }).toString()}`
}