import { oc as contractBuilder } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { z } from 'zod'
import { PgInteger, PgText } from './storable.ts'

const oc = contractBuilder.errors({})

/** Every daily puzzle route carries these tags; `internal` keeps it out of the public OpenAPI document */
export const PRIVATE_DAILY_PUZZLE_TAGS = ['internal', 'daily-puzzle']

/**
 * The daily song puzzle (gekichumai/meta#99), a web experiment behind the PostHog flag `daily-song-puzzle`. A private
 * route, not part of `publicContractRoutes`: the web calls it through `dailyPuzzleApiClient`, the public OpenAPI
 * document leaves it out (`internal`), and the experiment can change or remove it without breaking a public API caller.
 *
 * `today` names the running puzzle and never the answer. `guess` compares one guessed song with a puzzle's answer and
 * returns the clues; it names the answer only when the guess solves the puzzle or is the last one allowed.
 */

const VerdictSchema = z.enum(['match', 'near', 'miss'])
const DirectionSchema = z.enum(['higher', 'lower']).nullable()

export const DailyPuzzleTodaySchema = z.object({
  number: PgInteger.positive(),
  /** The puzzle's date in UTC+8, `YYYY-MM-DD` */
  date: PgText,
  /** When the next puzzle starts (00:00 UTC+8), RFC 3339 */
  nextPuzzleAt: PgText,
  maxGuesses: PgInteger.positive(),
})
export type DailyPuzzleToday = z.infer<typeof DailyPuzzleTodaySchema>

export const DailyGuessFeedbackSchema = z.object({
  songId: PgText,
  solved: z.boolean(),
  genre: z.object({ value: PgText, verdict: VerdictSchema }),
  version: z.object({ value: PgText, verdict: VerdictSchema, direction: DirectionSchema }),
  // oxlint-disable-next-line no-restricted-properties -- an output, never stored; a BPM can be a decimal
  bpm: z.object({ value: z.number().nullable(), verdict: VerdictSchema, direction: DirectionSchema }),
  level: z.object({
    value: PgText.nullable(),
    // oxlint-disable-next-line no-restricted-properties -- an output, never stored; an internal level is a decimal
    internalLevel: z.number().nullable(),
    verdict: VerdictSchema,
    direction: DirectionSchema,
  }),
  artist: z.object({ value: PgText, verdict: VerdictSchema }),
})
export type DailyGuessFeedbackDto = z.infer<typeof DailyGuessFeedbackSchema>

export const DailyPuzzleGuessInputSchema = z.object({
  /** Bounded like every private input: puzzle #100000 is about 270 years away */
  number: PgInteger.positive().max(100_000),
  songId: PgText.regex(/^dsng_[0-9a-z]{10}$/),
  /** Which guess this is, from 1; the last one allowed also reveals the answer */
  attempt: PgInteger.positive().max(100),
})

export const DailyPuzzleGuessOutputSchema = z.object({
  feedback: DailyGuessFeedbackSchema,
  /** The answer, only once the puzzle is over for this player: solved, or out of guesses */
  answer: z.object({ songId: PgText }).nullable(),
})
export type DailyPuzzleGuessOutput = z.infer<typeof DailyPuzzleGuessOutputSchema>

export const dailyPuzzleContract = {
  today: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/daily-puzzle/today',
        summary: 'The running daily song puzzle',
        tags: PRIVATE_DAILY_PUZZLE_TAGS,
        spec: (spec) => ({ ...spec, security: [] }),
      }),
    )
    .output(DailyPuzzleTodaySchema),
  guess: oc
    .meta(
      openapi({
        method: 'POST',
        path: '/daily-puzzle/guess',
        summary: "Compare a guessed song with a daily puzzle's answer",
        tags: PRIVATE_DAILY_PUZZLE_TAGS,
        spec: (spec) => ({ ...spec, security: [] }),
      }),
    )
    .input(DailyPuzzleGuessInputSchema)
    .output(DailyPuzzleGuessOutputSchema),
}