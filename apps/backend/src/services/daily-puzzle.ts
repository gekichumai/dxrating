import { createHmac } from 'node:crypto'
import type { DailyPuzzleGuessOutput, DailyPuzzleToday } from '@gekichumai/api-contract'
import type { Song } from '@gekichumai/dxdata'
import {
  compareDailyGuess,
  DAILY_PUZZLE_MAX_GUESSES,
  dailyPuzzleDate,
  dailyPuzzleNumberAt,
  dailyPuzzleStartsAt,
  isGuessableSong,
  pickDailyAnswer,
} from '@gekichumai/maimai-domain'

/**
 * The daily song puzzle's answers (gekichumai/meta#99). Each day's answer is the candidate song with the lowest keyed
 * hash of the puzzle number and the song ID (`pickDailyAnswer`). The key derives from the auth secret, so nobody can
 * work the answers out from this public source, and every server instance picks the same song without storing it.
 */

/** The key of the answers' hashes: a subkey of the auth secret, which it reveals nothing of */
export const dailyPuzzleKey = (secret: string) =>
  createHmac('sha256', secret).update('dxrating daily-puzzle answer v1').digest()

export const dailyPuzzleToday = (nowMs: number): DailyPuzzleToday => {
  const number = dailyPuzzleNumberAt(nowMs)
  return {
    number,
    date: dailyPuzzleDate(number),
    nextPuzzleAt: new Date(dailyPuzzleStartsAt(number + 1)).toISOString(),
    maxGuesses: DAILY_PUZZLE_MAX_GUESSES,
  }
}

export interface DailyPuzzleCatalog {
  catalogRunId: string
  songs: readonly Song[]
  getSong: (songId: string) => Song | undefined
}

export type DailyGuessResult =
  | { kind: 'ok'; output: DailyPuzzleGuessOutput }
  /** A puzzle that has not started yet */
  | { kind: 'not-open' }
  /** A song the catalog does not have, or one that cannot be guessed */
  | { kind: 'unknown-song' }
  /** The catalog has no candidate for the puzzle */
  | { kind: 'no-answer' }

/** Puzzles whose answers stay pinned: today's and the latest days before it, which an open page may still play */
const MAX_PINNED_ANSWERS = 16

export const createDailyPuzzle = (key: Buffer) => {
  const rank = (puzzleNumber: number, songId: string) =>
    createHmac('sha256', key).update(`${puzzleNumber}:${songId}`).digest('hex')
  /**
   * Each puzzle's answer, pinned by the first catalog that served it. A later publication can change which songs are
   * candidates on the running day (a sheet gains `cn` or `intl`, or loses `jp`), so picking again from every new
   * catalog could switch the answer under players who are part-way through. A pinned answer stays while the catalog
   * still has it; this lasts for the process's lifetime, so a restart picks again from the catalog current then.
   */
  const answers = new Map<number, string>()

  const answerOf = (catalog: DailyPuzzleCatalog, puzzleNumber: number) => {
    const pinned = answers.get(puzzleNumber)
    const pinnedSong = pinned === undefined ? undefined : catalog.getSong(pinned)
    if (pinnedSong && isGuessableSong(pinnedSong)) return pinnedSong
    // Hashing every candidate takes a few milliseconds, once per puzzle
    const picked = pickDailyAnswer(catalog.songs, puzzleNumber, rank)
    if (!picked) return undefined
    answers.set(puzzleNumber, picked.id)
    if (answers.size > MAX_PINNED_ANSWERS) answers.delete(Math.min(...answers.keys()))
    return catalog.getSong(picked.id)
  }

  const guess = (
    catalog: DailyPuzzleCatalog,
    input: { number: number; songId: string; attempt: number },
    nowMs: number,
  ): DailyGuessResult => {
    // Past puzzles stay playable (a page left open over the reset keeps working); future ones are closed
    if (input.number > dailyPuzzleNumberAt(nowMs)) return { kind: 'not-open' }
    const guessed = catalog.getSong(input.songId)
    if (!guessed || !isGuessableSong(guessed)) return { kind: 'unknown-song' }
    const answer = answerOf(catalog, input.number)
    if (!answer) return { kind: 'no-answer' }
    const feedback = compareDailyGuess(guessed, answer)
    const over = feedback.solved || input.attempt >= DAILY_PUZZLE_MAX_GUESSES
    return { kind: 'ok', output: { feedback, answer: over ? { songId: answer.id } : null } }
  }

  return { guess, answerOf }
}

export type DailyPuzzle = ReturnType<typeof createDailyPuzzle>