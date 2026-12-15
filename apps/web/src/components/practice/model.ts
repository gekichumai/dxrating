import {
  meetsPlateCondition,
  recommendRatingRaises,
  resolveBest50Bucket,
  SCORE_COEFFICIENT_TABLE,
  type PlateKind,
  type PlateRecord,
  type RatingRecommendation,
  type Region,
  type SongCatalog,
  type VersionedSheet,
} from '@gekichumai/maimai-domain'
import { z } from 'zod'

export const PRACTICE_LIMIT = 3
// Only actual rank changes count. The coefficient table also has intermediate steps such as 99.9999.
export const PRACTICE_TARGETS: readonly number[] = [
  ...SCORE_COEFFICIENT_TABLE.filter(([, , rank], i, rows) => i > 0 && rank !== rows[i - 1]?.[2]).map(([rate]) => rate),
  101,
]

const objectiveSchema = z.union([
  z.number().refine((value) => PRACTICE_TARGETS.includes(value)),
  z.enum(['kiwami', 'shin', 'maimai']),
])
export type PracticeObjective = z.infer<typeof objectiveSchema>

export function platePracticeTarget(kind: PlateKind): PracticeObjective {
  if (kind === 'sho') return 100
  if (kind === 'hasha') return 80
  return kind
}

const goalSchema = z.object({
  sheetId: z.string().regex(/^dsht_[A-Za-z0-9]{1,32}$/),
  target: objectiveSchema,
  baseline: z.number().min(0).max(101).nullable(),
})
export type PracticeGoal = z.infer<typeof goalSchema>
export type PracticeTarget = Pick<PracticeGoal, 'sheetId' | 'target'>
export const practiceSchema = z
  .array(goalSchema)
  .max(PRACTICE_LIMIT)
  .refine((goals) => new Set(goals.map(({ sheetId }) => sheetId)).size === goals.length)

export function practiceSheet(catalog: SongCatalog, region: Region, sheetId: string): VersionedSheet | null {
  const sheet = catalog.getById(sheetId)
  return sheet && isPracticeSheet(sheet, region, catalog.version) ? sheet : null
}

export function isPracticeSheet(sheet: VersionedSheet, region: Region, version: SongCatalog['version']): boolean {
  return (
    sheet.isRatingEligible &&
    sheet.internalLevelValue > 0 &&
    (region === '_generic' || sheet.serverIds.includes(region)) &&
    resolveBest50Bucket(sheet.version, version, region) !== null
  )
}

export function nextPracticeTarget(current: number | null): number {
  if (current === null) return 97
  return PRACTICE_TARGETS.find((rate) => rate > current) ?? 101
}

/** Preserve the player's baseline and goal for charts already pinned. A shared list fits in full or adds nothing. */
export function addGoals(
  existing: readonly PracticeGoal[],
  targets: readonly PracticeTarget[],
  score: (sheetId: string) => number | null,
): PracticeGoal[] | null {
  const goals = [...existing]
  for (const { sheetId, target } of targets) {
    if (goals.some((goal) => goal.sheetId === sheetId)) continue
    goals.push({ sheetId, target, baseline: score(sheetId) })
  }
  const result = practiceSchema.safeParse(goals)
  return result.success ? result.data : null
}

/** With best scores alone, an unchanged score cannot tell us whether the player tried the chart. */
export function goalProgress({ baseline, target }: PracticeGoal, current: number | null, record?: PlateRecord) {
  return {
    reached: typeof target === 'number' ? current !== null && current >= target : meetsPlateCondition(target, record),
    improvement: current !== null && baseline !== null && current > baseline ? current - baseline : null,
  }
}

type RecommendationInput = Pick<
  Parameters<typeof recommendRatingRaises>[0],
  'best50' | 'records' | 'sheets' | 'version' | 'region'
>

/** As on iOS, prefer a small next step on a familiar chart. Only extrapolate from a substantial set of scores. */
export function reachableRecommendations({ sheets, best50, records, version, region }: RecommendationInput) {
  const input = { best50, records, version, region, limit: Number.POSITIVE_INFINITY }
  const familiar = recommendRatingRaises({
    ...input,
    sheets: sheets.filter(({ id }) => records.has(id)),
    targets: PRACTICE_TARGETS,
  })
  const score = (item: RatingRecommendation) =>
    item.gain / (1 + 3 * (item.targetAchievement - (item.currentAchievement ?? 0)))
  const suggestions = familiar
    .filter(
      ({ currentAchievement, targetAchievement }) =>
        currentAchievement !== null && targetAchievement <= nextPracticeTarget(nextPracticeTarget(currentAchievement)),
    )
    .sort((a, b) => score(b) - score(a))

  const counted = [...best50.b15, ...best50.b35]
  if (counted.length < 10) return suggestions
  const highest = Math.max(...counted.map(({ sheet }) => sheet.internalLevelValue))
  const typical = counted.map(({ entry }) => entry.achievementRate).sort((a, b) => a - b)[
    Math.floor(counted.length / 2)
  ]!
  const unfamiliar = recommendRatingRaises({
    ...input,
    sheets: sheets.filter(({ id }) => !records.has(id)),
    maxLevel: highest + 0.2,
  })
  const ceiling = nextPracticeTarget(typical)
  return [...suggestions, ...unfamiliar.filter((item) => item.targetAchievement <= ceiling)]
}