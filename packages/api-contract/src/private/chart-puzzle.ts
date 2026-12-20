import { oc as contractBuilder } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { z } from 'zod'
import { DailyGuessFeedbackSchema, DailyPuzzleTodaySchema } from './daily-puzzle.ts'
import { PgInteger, PgText } from './storable.ts'

const oc = contractBuilder.errors({})

/** Every chart puzzle route carries these tags; `internal` keeps it out of the public OpenAPI document */
export const PRIVATE_CHART_PUZZLE_TAGS = ['internal', 'chart-puzzle']

export const ChartPuzzleStageSchema = z.enum(['core', 'wide'])
export type ChartPuzzleStageDto = z.infer<typeof ChartPuzzleStageSchema>

export const ChartPuzzleThemeSchema = z.enum(['light', 'dark'])
export type ChartPuzzleThemeDto = z.infer<typeof ChartPuzzleThemeSchema>

export const ChartPuzzleTodaySchema = DailyPuzzleTodaySchema
export type ChartPuzzleToday = z.infer<typeof ChartPuzzleTodaySchema>

export const ChartPuzzleGuessInputSchema = z.object({
  /** Bounded like every private input: puzzle #100000 is about 270 years away */
  number: PgInteger.positive().max(100_000),
  songId: PgText.regex(/^dsng_[0-9a-z]{10}$/),
  /** Which guess this is, from 1; the last one allowed also reveals the answer */
  attempt: PgInteger.positive().max(100),
})

export const ChartPuzzleHintsSchema = z.object({
  wideAvailable: z.boolean(),
  sheet: z
    .object({
      type: z.enum(['std', 'dx']),
      level: PgText,
    })
    .nullable(),
  song: z
    .object({
      genre: PgText,
      bpmBand: PgText,
    })
    .nullable(),
})
export type ChartPuzzleHintsDto = z.infer<typeof ChartPuzzleHintsSchema>

export const ChartPuzzleAnswerSchema = z.object({
  songId: PgText,
  type: z.enum(['std', 'dx']),
  difficulty: z.literal('master'),
  level: PgText,
})
export type ChartPuzzleAnswerDto = z.infer<typeof ChartPuzzleAnswerSchema>

export const ChartPuzzleGuessOutputSchema = z.object({
  feedback: DailyGuessFeedbackSchema,
  hints: ChartPuzzleHintsSchema,
  /** The answer, only once the puzzle is over for this player: solved, or out of guesses */
  answer: ChartPuzzleAnswerSchema.nullable(),
})
export type ChartPuzzleGuessOutput = z.infer<typeof ChartPuzzleGuessOutputSchema>

export const chartPuzzleContract = {
  today: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/chart-puzzle/today',
        summary: 'The running daily chart puzzle',
        tags: PRIVATE_CHART_PUZZLE_TAGS,
        spec: (spec) => ({ ...spec, security: [] }),
      }),
    )
    .output(ChartPuzzleTodaySchema),
  guess: oc
    .meta(
      openapi({
        method: 'POST',
        path: '/chart-puzzle/guess',
        summary: "Compare a guessed song with a daily chart puzzle's answer",
        tags: PRIVATE_CHART_PUZZLE_TAGS,
        spec: (spec) => ({ ...spec, security: [] }),
      }),
    )
    .input(ChartPuzzleGuessInputSchema)
    .output(ChartPuzzleGuessOutputSchema),
}