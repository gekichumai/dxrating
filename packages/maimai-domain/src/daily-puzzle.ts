import { CategoryEnum, DifficultyEnum, ServerEnum, TypeEnum, VERSION_ID_MAP, type Song } from '@gekichumai/dxdata'

/**
 * The daily song puzzle (gekichumai/meta#99): one song a day, the same for everyone, guessed from clues.
 *
 * Puzzle #1 is 2026-12-01 in UTC+8, and each puzzle runs from 00:00 to 24:00 UTC+8 (CN, HK and TW are the largest
 * audience; it is 01:00 in Japan). Every guess is compared with the answer on five clues: genre, version, BPM, the
 * MASTER level and the artist. The answer is chosen on the server, which answers each guess with its feedback, so the
 * answer never reaches a client before the puzzle ends.
 */

export const DAILY_PUZZLE_MAX_GUESSES = 8

const DAY_MS = 86_400_000
const UTC8_OFFSET_MS = 8 * 3_600_000
/** Days from 1970-01-01 to 2026-12-01, the date of puzzle #1 */
const FIRST_PUZZLE_DAY = Date.UTC(2026, 11, 1) / DAY_MS

const dayInUtc8 = (timestampMs: number) => Math.floor((timestampMs + UTC8_OFFSET_MS) / DAY_MS)

/** The number of the puzzle running at a moment; 0 or less before puzzle #1 */
export function dailyPuzzleNumberAt(timestampMs: number): number {
  return dayInUtc8(timestampMs) - FIRST_PUZZLE_DAY + 1
}

/** The UTC+8 date (`YYYY-MM-DD`) of a puzzle */
export function dailyPuzzleDate(puzzleNumber: number): string {
  return new Date((FIRST_PUZZLE_DAY + puzzleNumber - 1) * DAY_MS).toISOString().slice(0, 10)
}

/** When a puzzle starts: 00:00 UTC+8 of its date, as a timestamp */
export function dailyPuzzleStartsAt(puzzleNumber: number): number {
  return (FIRST_PUZZLE_DAY + puzzleNumber - 1) * DAY_MS - UTC8_OFFSET_MS
}

const isStandardSheet = (sheet: Song['sheets'][number]) => sheet.type === TypeEnum.DX || sheet.type === TypeEnum.STD

/** The songs a player can guess: every song with a standard chart (Utage-only songs are left out) */
export function isGuessableSong(song: Song): boolean {
  return song.category !== CategoryEnum.宴会場 && song.sheets.some(isStandardSheet)
}

const masterSheets = (song: Song) =>
  song.sheets.filter((sheet) => isStandardSheet(sheet) && sheet.difficulty === DifficultyEnum.Master)

/**
 * The song's hardest MASTER chart, which the level clue compares by the sheet's own internal level in the document:
 * the same for every player, whatever their region or game version (a region's catalog can rate the chart otherwise)
 */
export const dailyPuzzleLevelSheet = (song: Song): Song['sheets'][number] | undefined =>
  masterSheets(song).reduce<Song['sheets'][number] | undefined>(
    (hardest, sheet) => (!hardest || sheet.internalLevelValue > hardest.internalLevelValue ? sheet : hardest),
    undefined,
  )

const ANSWER_SERVERS = [ServerEnum.JP, ServerEnum.INTL, ServerEnum.CN]

/**
 * Whether a song can be a puzzle's answer: a guessable song with a BPM and a MASTER chart that plays on the Japanese,
 * international and Chinese servers, released before the puzzle's date. The date keeps the songs that a game update
 * adds out of the puzzle running on that day. It does not cover the servers: a publication that adds `cn` or `intl` to
 * an older song's MASTER sheet, or removes `jp`, changes the pool of every day, today's included, so a caller that must
 * not change a running puzzle's answer pins it.
 */
export function isDailyAnswerCandidate(song: Song, puzzleDate: string): boolean {
  if (!isGuessableSong(song) || !song.bpm) return false
  const playable = masterSheets(song).some((sheet) =>
    ANSWER_SERVERS.every((server) => sheet.serverIds.includes(server)),
  )
  if (!playable) return false
  const released = song.sheets
    .filter(isStandardSheet)
    .map((sheet) => sheet.releaseDate)
    .filter((date): date is string => !!date)
    .sort()[0]
  return released !== undefined && released < puzzleDate
}

/**
 * A puzzle's answer among the songs: the candidate with the lowest rank, where `rank` is a keyed hash of the puzzle
 * number and the song ID (rendezvous hashing). Adding a song changes an answer only when the new song outranks it, and
 * removing one only when it was the answer, so most catalog updates leave a day's answer alone.
 */
export function pickDailyAnswer(
  songs: readonly Song[],
  puzzleNumber: number,
  rank: (puzzleNumber: number, songId: string) => string,
): Song | undefined {
  const puzzleDate = dailyPuzzleDate(puzzleNumber)
  let best: { song: Song; rank: string } | undefined
  for (const song of songs) {
    if (!isDailyAnswerCandidate(song, puzzleDate)) continue
    const songRank = rank(puzzleNumber, song.id)
    if (!best || songRank < best.rank) best = { song, rank: songRank }
  }
  return best?.song
}

/** `match`: the same; `near`: close (see each clue); `miss`: neither */
export type DailyClueVerdict = 'match' | 'near' | 'miss'
/** Whether the answer's value is above or below the guess's, for ordered clues; null on a match */
export type DailyClueDirection = 'higher' | 'lower' | null

export interface DailyGuessFeedback {
  songId: string
  solved: boolean
  genre: { value: string; verdict: DailyClueVerdict }
  /** Near: within two versions (about a year) */
  version: { value: string; verdict: DailyClueVerdict; direction: DailyClueDirection }
  /** Near: within 15 BPM */
  bpm: { value: number | null; verdict: DailyClueVerdict; direction: DailyClueDirection }
  /** The hardest MASTER chart's level and internal level. Near: within 0.5 */
  level: {
    value: string | null
    internalLevel: number | null
    verdict: DailyClueVerdict
    direction: DailyClueDirection
  }
  artist: { value: string; verdict: DailyClueVerdict }
}

/**
 * How far a guess can be from the answer and still be `near`, per ordered clue: versions apart, BPM, and internal level.
 * The web's hints (what a player's verdicts imply) read the same numbers, so they never claim more than a verdict says.
 */
export const DAILY_NEAR_LIMITS = { version: 2, bpm: 15, level: 0.5 } as const

function compareOrdered(
  guess: number | undefined,
  answer: number | undefined,
  near: number,
): { verdict: DailyClueVerdict; direction: DailyClueDirection } {
  if (guess === undefined || answer === undefined) return { verdict: 'miss', direction: null }
  // Internal levels are tenths: compare them as integers so 13.7 - 13.2 is not 0.49999
  const difference = Math.round((answer - guess) * 10) / 10
  if (difference === 0) return { verdict: 'match', direction: null }
  return {
    verdict: Math.abs(difference) <= near ? 'near' : 'miss',
    direction: difference > 0 ? 'higher' : 'lower',
  }
}

const normalizeArtist = (artist: string) => artist.normalize('NFKC').trim().toLowerCase()

/** Compares a guessed song with the answer, clue by clue. Only the guess's own values are in the result. */
export function compareDailyGuess(guess: Song, answer: Song): DailyGuessFeedback {
  const guessLevel = dailyPuzzleLevelSheet(guess)
  const answerLevel = dailyPuzzleLevelSheet(answer)
  return {
    songId: guess.id,
    solved: guess.id === answer.id,
    genre: { value: guess.category, verdict: guess.category === answer.category ? 'match' : 'miss' },
    version: {
      value: guess.version,
      ...compareOrdered(
        VERSION_ID_MAP.get(guess.version),
        VERSION_ID_MAP.get(answer.version),
        DAILY_NEAR_LIMITS.version,
      ),
    },
    bpm: { value: guess.bpm ?? null, ...compareOrdered(guess.bpm, answer.bpm, DAILY_NEAR_LIMITS.bpm) },
    level: {
      value: guessLevel?.level ?? null,
      internalLevel: guessLevel?.internalLevelValue ?? null,
      ...compareOrdered(guessLevel?.internalLevelValue, answerLevel?.internalLevelValue, DAILY_NEAR_LIMITS.level),
    },
    artist: {
      value: guess.artist,
      verdict: normalizeArtist(guess.artist) === normalizeArtist(answer.artist) ? 'match' : 'miss',
    },
  }
}