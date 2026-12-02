import { oc as contractBuilder } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { z } from 'zod'

const oc = contractBuilder.errors({})

/**
 * The daily song puzzle (gekichumai/meta#99), a web experiment behind the PostHog flag `daily-song-puzzle`. Tagged
 * `internal`, so it stays out of the public API documentation while the experiment runs.
 *
 * `today` names the running puzzle and never the answer. `guess` compares one guessed song with a puzzle's answer and
 * returns the clues; it names the answer only when the guess solves the puzzle or is the last one allowed.
 */

const VerdictSchema = z.enum(['match', 'near', 'miss'])
const DirectionSchema = z.enum(['higher', 'lower']).nullable()

export const DailyPuzzleTodaySchema = z.object({
  number: z.number().int().positive(),
  /** The puzzle's date in UTC+8, `YYYY-MM-DD` */
  date: z.string(),
  /** When the next puzzle starts (00:00 UTC+8), RFC 3339 */
  nextPuzzleAt: z.string(),
  maxGuesses: z.number().int().positive(),
})
export type DailyPuzzleToday = z.infer<typeof DailyPuzzleTodaySchema>

export const DailyGuessFeedbackSchema = z.object({
  songId: z.string(),
  solved: z.boolean(),
  genre: z.object({ value: z.string(), verdict: VerdictSchema }),
  version: z.object({ value: z.string(), verdict: VerdictSchema, direction: DirectionSchema }),
  bpm: z.object({ value: z.number().nullable(), verdict: VerdictSchema, direction: DirectionSchema }),
  level: z.object({
    value: z.string().nullable(),
    internalLevel: z.number().nullable(),
    verdict: VerdictSchema,
    direction: DirectionSchema,
  }),
  artist: z.object({ value: z.string(), verdict: VerdictSchema }),
})
export type DailyGuessFeedbackDto = z.infer<typeof DailyGuessFeedbackSchema>

export const DailyPuzzleGuessInputSchema = z.object({
  number: z.number().int().positive(),
  songId: z.string().regex(/^dsng_[0-9a-z]{10}$/),
  /** Which guess this is, from 1; the last one allowed also reveals the answer */
  attempt: z.number().int().positive(),
})

export const DailyPuzzleGuessOutputSchema = z.object({
  feedback: DailyGuessFeedbackSchema,
  /** The answer, only once the puzzle is over for this player: solved, or out of guesses */
  answer: z.object({ songId: z.string() }).nullable(),
})
export type DailyPuzzleGuessOutput = z.infer<typeof DailyPuzzleGuessOutputSchema>

export const dailyPuzzleContract = {
  today: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/daily-puzzle/today',
        summary: 'The running daily song puzzle',
        tags: ['internal'],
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
        tags: ['internal'],
        spec: (spec) => ({ ...spec, security: [] }),
      }),
    )
    .input(DailyPuzzleGuessInputSchema)
    .output(DailyPuzzleGuessOutputSchema),
}