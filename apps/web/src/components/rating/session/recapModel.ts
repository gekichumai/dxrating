import type { VersionEnum } from '@gekichumai/dxdata'
import {
  calculateBest50,
  calculateRatingAward,
  comboFlagRank,
  toRatingEntries,
  type RatingRecommendation,
  type Region,
  type SongCatalog,
  syncFlagRank,
  type VersionedSheet,
} from '@gekichumai/maimai-domain'
import type { PlayEntry } from '@/components/rating/RatingCalculatorAddEntryForm'
import { reachableRecommendations } from '@/components/practice/model'
import { diffEntries, type ChartScore } from '@/models/scores/importPlan'
import { groupUserRecords } from '@/models/userRecords'

/**
 * The recap after an import (meta#99 S5): what the import changed since the save was last synced. It is read from the
 * save before and after the import, so it needs no history of its own: the save before the import is the last sync.
 */

/** Plays further apart than this belong to different sessions at the arcade */
export const SESSION_GAP_MS = 3 * 60 * 60 * 1000
/** maimai NET's recent page lists this many plays; a session that fills it may have had more */
export const RECENT_PLAY_LIMIT = 50
/** New bests listed by name; the rest are counted */
export const NEW_BEST_LIST_LIMIT = 3
/** The next target is a step of at most this many achievement points on a chart already played, when there is one */
const NEAR_TARGET_STEP = 1

export interface RecentPlay {
  play: { timestamp?: string }
}

export interface SessionRecapInput {
  previousEntries: readonly PlayEntry[]
  nextEntries: readonly PlayEntry[]
  /** maimai NET's recent plays, newest first; absent for an import without them (a file, another provider) */
  recent?: readonly RecentPlay[]
}

export interface NewBest {
  sheet: VersionedSheet
  before: ChartScore | null
  after: ChartScore
}

export interface SessionRecap {
  /** The B50 total before the import; null when the save was empty (the first import) */
  ratingBefore: number | null
  ratingAfter: number
  /** Charts the import added or raised; none on the first import, where every chart is new */
  newBestCount: number
  /** The new bests that raise the chart rating most, at most {@link NEW_BEST_LIST_LIMIT} */
  newBests: NewBest[]
  /** The latest session in the recent plays; null without recent plays or timestamps */
  session: { playCount: number; atLeast: boolean; lastPlayedAt: number } | null
  /** One chart to try next time */
  nextTarget: RatingRecommendation | null
}

const ratingOf = (entries: readonly PlayEntry[], catalog: SongCatalog, version: VersionEnum, region: Region) =>
  calculateBest50({ catalog, version, region, entries: toRatingEntries(entries, catalog) })

const chartRating = (sheet: VersionedSheet, score: ChartScore | null) =>
  score ? calculateRatingAward(sheet.internalLevelValue, score.achievementRate, score.comboFlag).ratingAwardValue : 0

/**
 * Whether a chart's score is a new best: a chart not saved before, or a higher achievement, clear lamp, sync lamp or DX
 * score. A DX score the save did not have is not a best (a save from a source without DX scores would count every
 * chart), and neither is a score that went down in one field and up in another (`lowered`)
 */
export function isNewBest(before: ChartScore | null, after: ChartScore): boolean {
  if (!before) return true
  const ups = [
    Math.sign(after.achievementRate - before.achievementRate),
    Math.sign(comboFlagRank(after.comboFlag ?? undefined) - comboFlagRank(before.comboFlag ?? undefined)),
    Math.sign(syncFlagRank(after.syncFlag ?? undefined) - syncFlagRank(before.syncFlag ?? undefined)),
    before.dxScore === null || after.dxScore === null ? 0 : Math.sign(after.dxScore - before.dxScore),
  ]
  return ups.includes(1) && !ups.includes(-1)
}

/** The plays of the newest session: the newest play and every play before it with no gap over {@link SESSION_GAP_MS} */
export function latestSession(recent: readonly RecentPlay[] | undefined): SessionRecap['session'] {
  if (!recent?.length) return null
  const times = recent
    .map((record) => (record.play.timestamp ? Date.parse(record.play.timestamp) : Number.NaN))
    .filter(Number.isFinite)
    .sort((a, b) => b - a)
  const lastPlayedAt = times[0]
  if (lastPlayedAt === undefined) return null
  let playCount = 1
  while (playCount < times.length && times[playCount - 1]! - times[playCount]! <= SESSION_GAP_MS) playCount += 1
  return { playCount, atLeast: playCount === times.length && recent.length >= RECENT_PLAY_LIMIT, lastPlayedAt }
}

/** Prefer a small step on a familiar chart, then take the highest-ranked suggestion. */
export function pickNextTarget(recommendations: readonly RatingRecommendation[]): RatingRecommendation | null {
  return (
    recommendations.find(
      (item) =>
        item.currentAchievement !== null && item.targetAchievement - item.currentAchievement <= NEAR_TARGET_STEP,
    ) ??
    recommendations[0] ??
    null
  )
}

/** The save had no scores before the import: every chart is new, so none is counted as a new best */
const isFirstImport = (previousEntries: readonly PlayEntry[]) =>
  !previousEntries.some((entry) => Number.isFinite(entry.achievementRate))

/**
 * Whether the recap has news: a new best, or a higher B50 total. The first import into an empty save has neither. It
 * reads the save before and after only (no recommendations), so the import can decide cheaply whether to show the
 * recap by itself
 */
export function recapHasNews({
  input,
  catalog,
  version,
  region,
}: {
  input: Pick<SessionRecapInput, 'previousEntries' | 'nextEntries'>
  catalog: SongCatalog
  version: VersionEnum
  region: Region
}): boolean {
  const { previousEntries, nextEntries } = input
  if (isFirstImport(previousEntries)) return false
  const newBest = diffEntries(previousEntries, nextEntries).changes.some(
    (change) => change.after !== null && isNewBest(change.before, change.after),
  )
  if (newBest) return true
  return (
    ratingOf(nextEntries, catalog, version, region).statistics.b50Sum >
    ratingOf(previousEntries, catalog, version, region).statistics.b50Sum
  )
}

/**
 * Whether the import opens its panel on the recap. The visitor waits on an import they asked for, so a manual one
 * always does; an automatic one runs on page open while they read something else, so it does only when there is news
 */
export function recapRevealsItself(trigger: 'manual' | 'automatic', hasNews: () => boolean): boolean {
  return trigger === 'manual' || hasNews()
}

export function buildSessionRecap({
  input,
  catalog,
  version,
  region,
}: {
  input: SessionRecapInput
  catalog: SongCatalog
  version: VersionEnum
  region: Region
}): SessionRecap {
  const { previousEntries, nextEntries, recent } = input
  const after = ratingOf(nextEntries, catalog, version, region)
  const firstImport = isFirstImport(previousEntries)

  const newBests: NewBest[] = []
  let newBestCount = 0
  if (!firstImport) {
    for (const change of diffEntries(previousEntries, nextEntries).changes) {
      if (!change.after || !isNewBest(change.before, change.after)) continue
      newBestCount += 1
      const sheet = catalog.getById(change.sheetId)
      if (sheet) newBests.push({ sheet, before: change.before, after: change.after })
    }
    newBests.sort(
      (a, b) =>
        chartRating(b.sheet, b.after) -
          chartRating(b.sheet, b.before) -
          (chartRating(a.sheet, a.after) - chartRating(a.sheet, a.before)) ||
        b.after.achievementRate - a.after.achievementRate,
    )
  }

  const records = new Map(
    [...groupUserRecords(nextEntries, (id) => catalog.getById(id))].map(([sheetId, record]) => [sheetId, record.best]),
  )
  const recommendations = reachableRecommendations({
    sheets: catalog.sheets,
    best50: after,
    records,
    version,
    region,
  })

  return {
    ratingBefore: firstImport ? null : ratingOf(previousEntries, catalog, version, region).statistics.b50Sum,
    ratingAfter: after.statistics.b50Sum,
    newBestCount,
    newBests: newBests.slice(0, NEW_BEST_LIST_LIMIT),
    session: latestSession(recent),
    nextTarget: pickNextTarget(recommendations),
  }
}