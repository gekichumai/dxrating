import { TypeEnum, type NoteCounts } from '@gekichumai/dxdata'
import { z } from 'zod'

/**
 * Validation and sanitization of 5x5 playlog judgement tables (gekichumai/meta#90, #121).
 *
 * A malformed or inconsistent table is dropped to `null` by {@link sanitizePlaylogDetailForSheet} rather than failing
 * the playlog row itself: maimai NET's recent play metadata (achievement, flags, playedAt, track) remains valid even
 * when a detail page cannot be read or disagrees with catalog note counts.
 */

export const PlaylogJudgementRowSchema = z.strictObject({
  criticalPerfect: z.int32().nonnegative(),
  perfect: z.int32().nonnegative(),
  great: z.int32().nonnegative(),
  good: z.int32().nonnegative(),
  miss: z.int32().nonnegative(),
})
export type PlaylogJudgementRow = z.output<typeof PlaylogJudgementRowSchema>

export const PlaylogJudgementTableSchema = z.strictObject({
  tap: PlaylogJudgementRowSchema,
  hold: PlaylogJudgementRowSchema,
  slide: PlaylogJudgementRowSchema,
  touch: PlaylogJudgementRowSchema.nullable(),
  break: PlaylogJudgementRowSchema,
})
export type PlaylogJudgementTable = z.output<typeof PlaylogJudgementTableSchema>

export const PlaylogCountOfTotalSchema = z
  .strictObject({
    achieved: z.int32().nonnegative(),
    total: z.int32().positive(),
  })
  .refine((value) => value.achieved <= value.total, {
    message: 'achieved must be <= total',
  })
export type PlaylogCountOfTotal = z.output<typeof PlaylogCountOfTotalSchema>

export function playlogRowTotal(row: PlaylogJudgementRow): number {
  return row.criticalPerfect + row.perfect + row.great + row.good + row.miss
}

export function playlogTotalNotes(judgements: PlaylogJudgementTable): number {
  return (
    playlogRowTotal(judgements.tap) +
    playlogRowTotal(judgements.hold) +
    playlogRowTotal(judgements.slide) +
    (judgements.touch ? playlogRowTotal(judgements.touch) : 0) +
    playlogRowTotal(judgements.break)
  )
}

export const PlaylogDetailSchema = z
  .strictObject({
    judgements: PlaylogJudgementTableSchema,
    fast: z.int32().nonnegative().nullable(),
    late: z.int32().nonnegative().nullable(),
    maxCombo: PlaylogCountOfTotalSchema.nullable(),
    maxSync: PlaylogCountOfTotalSchema.nullable(),
  })
  .refine((detail) => playlogTotalNotes(detail.judgements) > 0, {
    message: 'total notes must be positive',
  })
export type PlaylogDetail = z.output<typeof PlaylogDetailSchema>

export interface PlaylogSheetNoteInfo {
  type?: string
  isTypeUtage?: boolean
  noteCounts?: NoteCounts | null
}

/** Validates the standalone shape and internal consistency of a playlog detail without sheet context. */
export function validatePlaylogDetail(detail: unknown): PlaylogDetail | null {
  if (detail == null) return null
  const parsed = PlaylogDetailSchema.safeParse(detail)
  return parsed.success ? parsed.data : null
}

/**
 * Validates `detail` and checks consistency against `sheet.noteCounts` (when present) and `dxScore` (when non-null).
 * Returns the validated `PlaylogDetail`, or `null` if malformed or inconsistent.
 */
export function sanitizePlaylogDetailForSheet(
  detail: unknown,
  sheet: PlaylogSheetNoteInfo | null | undefined,
  dxScore: number | null | undefined,
): PlaylogDetail | null {
  const valid = validatePlaylogDetail(detail)
  if (!valid) return null

  const totalNotes = playlogTotalNotes(valid.judgements)

  if (dxScore !== null && dxScore !== undefined) {
    if (!Number.isSafeInteger(dxScore) || dxScore < 0 || dxScore > totalNotes * 3) {
      return null
    }
  }

  if (sheet) {
    if (sheet.type === TypeEnum.STD && valid.judgements.touch !== null) {
      return null
    }

    const nc = sheet.noteCounts
    if (nc) {
      if (nc.tap !== undefined && playlogRowTotal(valid.judgements.tap) !== nc.tap) return null
      if (nc.hold !== undefined && playlogRowTotal(valid.judgements.hold) !== nc.hold) return null
      if (nc.slide !== undefined && playlogRowTotal(valid.judgements.slide) !== nc.slide) return null
      if (nc.break !== undefined && playlogRowTotal(valid.judgements.break) !== nc.break) return null

      if (nc.touch !== undefined) {
        if (nc.touch === 0) {
          if (valid.judgements.touch !== null) return null
        } else {
          if (valid.judgements.touch === null || playlogRowTotal(valid.judgements.touch) !== nc.touch) return null
        }
      } else if (nc.total !== undefined && nc.tap !== undefined) {
        // A non-UTAGE sheet with populated noteCounts and omitted `touch` (e.g. STD) has 0 touch notes.
        if (valid.judgements.touch !== null) return null
      }

      if (nc.total !== undefined && nc.total > 0 && totalNotes !== nc.total) {
        return null
      }
    }
  }

  return valid
}