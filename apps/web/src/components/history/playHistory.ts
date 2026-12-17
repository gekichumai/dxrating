import { DifficultyEnum } from '@gekichumai/dxdata'
import type { VersionedSheet } from '@gekichumai/maimai-domain'
import type { PlaylogDTO } from '@/lib/serverTypes'

export type Difficulty = DifficultyEnum

/** The five rows of the judgment panel, in the order the game lists them */
export const JUDGEMENT_KEYS = ['criticalPerfect', 'perfect', 'great', 'good', 'miss'] as const
export type JudgementKey = (typeof JUDGEMENT_KEYS)[number]
export type JudgementTotals = Record<JudgementKey, number>

/** The chart difficulties the panels cover, lowest first (utage charts have none of these) */
export const PLAY_DIFFICULTIES: readonly Difficulty[] = [
  DifficultyEnum.Basic,
  DifficultyEnum.Advanced,
  DifficultyEnum.Expert,
  DifficultyEnum.Master,
  DifficultyEnum.ReMaster,
]

/** One play, normalized once at the boundary: every panel reads this and nothing of the server's shape */
export interface PlayRow {
  id: string
  /** ISO 8601 timestamp */
  playedAt: string
  sheetId: string
  /** null when the sheet is not in the song catalog */
  songId: string | null
  title: string
  artist: string | null
  difficulty: Difficulty | null
  internalLevel: number | null
  /** Percent, e.g. 100.5 */
  achievement: number
  /** null when the play carries no judgment detail */
  judgements: JudgementTotals | null
}

export interface PlayFilter {
  difficulties: ReadonlySet<Difficulty>
  /** Matched against title and artist, case-insensitively; blank matches everything */
  query: string
  /** Percent */
  minAchievement: number
}

export const ALL_DIFFICULTIES: ReadonlySet<Difficulty> = new Set(PLAY_DIFFICULTIES)

export const DEFAULT_PLAY_FILTER: PlayFilter = { difficulties: ALL_DIFFICULTIES, query: '', minAchievement: 0 }

type PlaylogInput = Pick<PlaylogDTO, 'id' | 'sheetId' | 'playedAt' | 'achievement' | 'playlogDetail'>

const isDifficulty = (value: unknown): value is Difficulty => PLAY_DIFFICULTIES.some((d) => d === value)

const sumJudgements = (detail: NonNullable<PlaylogInput['playlogDetail']>): JudgementTotals => {
  const totals: JudgementTotals = { criticalPerfect: 0, perfect: 0, great: 0, good: 0, miss: 0 }
  const { tap, hold, slide, touch, break: breaks } = detail.judgements
  for (const row of [tap, hold, slide, touch, breaks]) {
    if (!row) continue
    for (const key of JUDGEMENT_KEYS) totals[key] += row[key]
  }
  return totals
}

/** Joins a playlog with its sheet; a sheet the catalog does not know keeps the play, with no level and the sheet ID as title */
export function toPlayRow(playlog: PlaylogInput, sheet: VersionedSheet | null): PlayRow {
  return {
    id: String(playlog.id),
    playedAt: playlog.playedAt,
    sheetId: playlog.sheetId,
    songId: sheet?.songId ?? null,
    title: sheet?.title ?? playlog.sheetId,
    artist: sheet?.artist ?? null,
    difficulty: sheet && isDifficulty(sheet.difficulty) ? sheet.difficulty : null,
    internalLevel: sheet && sheet.internalLevelValue > 0 ? sheet.internalLevelValue : null,
    achievement: playlog.achievement / 10000,
    judgements: playlog.playlogDetail ? sumJudgements(playlog.playlogDetail) : null,
  }
}

/**
 * Whether a play passes the filter. A play whose chart has no known difficulty passes the difficulty filter only
 * while every difficulty is selected, so it never shows up under a narrower choice it cannot be matched to.
 */
export function matchesFilter(row: PlayRow, filter: PlayFilter): boolean {
  if (row.difficulty ? !filter.difficulties.has(row.difficulty) : filter.difficulties.size < PLAY_DIFFICULTIES.length) {
    return false
  }
  if (row.achievement < filter.minAchievement) return false
  const query = filter.query.trim().toLowerCase()
  if (!query) return true
  return row.title.toLowerCase().includes(query) || (row.artist?.toLowerCase().includes(query) ?? false)
}

// --- Panels ---

export interface DailyCount {
  /** Local calendar day, `YYYY-MM-DD` */
  day: string
  plays: number
}

const pad = (n: number) => String(n).padStart(2, '0')
const localDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

/** Plays per local calendar day, days with plays only, oldest first */
export function dailyPlayCounts(rows: readonly PlayRow[]): DailyCount[] {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const time = new Date(row.playedAt)
    if (Number.isNaN(time.getTime())) continue
    const day = localDay(time)
    counts.set(day, (counts.get(day) ?? 0) + 1)
  }
  return [...counts].map(([day, plays]) => ({ day, plays })).sort((a, b) => a.day.localeCompare(b.day))
}

export interface SongStat {
  /** Song ID, or the sheet ID when the song is unknown */
  key: string
  title: string
  value: number
}

const TOP_SONGS = 15

/** Charts of one song count together; an unknown sheet stands for itself */
const songKey = (row: PlayRow) => row.songId ?? row.sheetId

const topSongs = (stats: Map<string, SongStat>): SongStat[] =>
  [...stats.values()].sort((a, b) => b.value - a.value || a.title.localeCompare(b.title)).slice(0, TOP_SONGS)

export function mostPlayedSongs(rows: readonly PlayRow[]): SongStat[] {
  const stats = new Map<string, SongStat>()
  for (const row of rows) {
    const key = songKey(row)
    const stat = stats.get(key) ?? { key, title: row.title, value: 0 }
    stat.value++
    stats.set(key, stat)
  }
  return topSongs(stats)
}

/** Top songs by their best achievement (percent) over any chart */
export function highestAchievement(rows: readonly PlayRow[]): SongStat[] {
  const stats = new Map<string, SongStat>()
  for (const row of rows) {
    const key = songKey(row)
    const stat = stats.get(key) ?? { key, title: row.title, value: row.achievement }
    stat.value = Math.max(stat.value, row.achievement)
    stats.set(key, stat)
  }
  return topSongs(stats)
}

/** Totals over the plays that carry judgment detail */
export function judgementTotals(rows: readonly PlayRow[]): JudgementTotals {
  const totals: JudgementTotals = { criticalPerfect: 0, perfect: 0, great: 0, good: 0, miss: 0 }
  for (const row of rows) {
    if (!row.judgements) continue
    for (const key of JUDGEMENT_KEYS) totals[key] += row.judgements[key]
  }
  return totals
}

export interface DifficultySummary {
  difficulty: Difficulty
  plays: number
  /** Percent; null without plays */
  averageAchievement: number | null
  bestAchievement: number | null
  uniqueSongs: number
}

/** One entry per difficulty, in {@link PLAY_DIFFICULTIES} order, including those with no plays */
export function difficultySummary(rows: readonly PlayRow[]): DifficultySummary[] {
  return PLAY_DIFFICULTIES.map((difficulty) => {
    const plays = rows.filter((row) => row.difficulty === difficulty)
    return {
      difficulty,
      plays: plays.length,
      averageAchievement: plays.length ? plays.reduce((sum, row) => sum + row.achievement, 0) / plays.length : null,
      bestAchievement: plays.length ? Math.max(...plays.map((row) => row.achievement)) : null,
      uniqueSongs: new Set(plays.map(songKey)).size,
    }
  })
}

export interface LevelPoint {
  id: string
  title: string
  difficulty: Difficulty
  internalLevel: number
  achievement: number
}

/** One point per play whose chart has a known difficulty and internal level */
export function levelScatter(rows: readonly PlayRow[]): LevelPoint[] {
  const points: LevelPoint[] = []
  for (const row of rows) {
    if (row.difficulty && row.internalLevel !== null) {
      points.push({
        id: row.id,
        title: row.title,
        difficulty: row.difficulty,
        internalLevel: row.internalLevel,
        achievement: row.achievement,
      })
    }
  }
  return points
}
