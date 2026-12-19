import {
  DifficultyEnum,
  TypeEnum,
  VERSION_SORT_ORDER,
  type ServerEnum,
  type Sheet,
  type SongCatalogDocument,
  type VersionEnum,
} from '@gekichumai/dxdata'
import { calculateRatingAward, LATEST_REGION_VERSIONS, sheetLevelOn } from '@gekichumai/maimai-domain'
import { buildSongHubChartPath } from '@/components/sheet/sheetLinks'

/** The level bands that get a constant table, highest first. URL slugs write `+` as `p` (`/constants/14p`). */
export const CONSTANT_TABLE_LEVELS = ['15', '14+', '14', '13+', '13', '12+', '12', '11+', '11', '10+', '10'] as const
export type ConstantTableLevel = (typeof CONSTANT_TABLE_LEVELS)[number]

export const constantTableSlug = (level: ConstantTableLevel) => level.replace('+', 'p')

export const constantTablePath = (level: ConstantTableLevel) => `/constants/${constantTableSlug(level)}`

export const parseConstantTableSlug = (slug: string): ConstantTableLevel | null =>
  CONSTANT_TABLE_LEVELS.find((level) => constantTableSlug(level) === slug.toLowerCase()) ?? null

/** The constant table a chart of this level belongs to, if any */
export const constantTableLevelOf = (level: string): ConstantTableLevel | null =>
  CONSTANT_TABLE_LEVELS.find((candidate) => candidate === level) ?? null

export type ConstantTableChart = {
  /** Public sheet ID, joins the user's records in the completion overlay */
  sheetId: string
  songId: string
  title: string
  artist: string
  /** Cover art name on the asset host */
  imageName: string
  type: TypeEnum
  difficulty: DifficultyEnum
  internalLevelValue: number
  version: VersionEnum
  serverIds: ServerEnum[]
  notes: number | null
  bpm: number | null
  /** Single-chart rating at SSS+ (100.5%) and SSS (100.0%) */
  ratingSssPlus: number
  ratingSss: number
  href: string
  /**
   * The catalog marks this internal level as an estimate (a level written `14+?`): set on charts whose value is not
   * confirmed yet, such as new songs on their first days
   */
  estimated?: true
}

/** A chart whose internal level changed in the current game version */
export type ConstantTableChange = {
  chart: ConstantTableChart
  /** The internal level in the version before */
  from: number
  /** The internal level now */
  to: number
}

export type ConstantTableGroup = {
  /** One decimal, e.g. `14.7` */
  constant: string
  charts: ConstantTableChart[]
}

export type ConstantTable = {
  level: ConstantTableLevel
  chartCount: number
  groups: ConstantTableGroup[]
  /** The game version the table describes (the JP server's current version) */
  version: VersionEnum
  /** When the catalog was built (RFC 3339), or '' when unknown */
  updatedAt: string
  /**
   * The charts of this level released last, when that release is in the current version: the newest additions at
   * this level, with their release date (YYYY-MM-DD)
   */
  latest: { releaseDate: string; charts: ConstantTableChart[] } | null
  /** Charts of this level whose internal level changed from the previous version to the current one */
  changes: ConstantTableChange[]
}

/** The version a table describes: the JP server's, which the constant tables and their titles follow */
export const CONSTANT_TABLE_VERSION: VersionEnum = LATEST_REGION_VERSIONS.jp

/** `14+?` is the catalog's mark for an internal level that is not confirmed yet */
const ESTIMATE_MARK = '?'

const previousVersionOf = (version: VersionEnum): VersionEnum | undefined => {
  const index = VERSION_SORT_ORDER.indexOf(version)
  return index > 0 ? (VERSION_SORT_ORDER[index - 1] as VersionEnum) : undefined
}

/**
 * A sheet's internal level in the version before `version`, when it differs from `to` (its value now). Only for sheets
 * released before `version` began, which the previous version had.
 */
function previousLevelOf(sheet: Sheet, version: VersionEnum, versionStart: string | undefined, to: number) {
  const previous = previousVersionOf(version)
  if (!previous || !versionStart || !sheet.releaseDate || sheet.releaseDate >= versionStart) return null
  const from = sheetLevelOn(sheet, { version: previous }).internalLevelValue
  return from > 0 && from !== to ? from : null
}

const difficultyOrder = Object.values(DifficultyEnum)

/**
 * Every playable standard (DX / STD) chart of one level, grouped by internal level from high to low, with the newest
 * additions and the internal level changes of the current version. Utage charts are left out: their levels are not
 * part of the rating ladder.
 */
export function buildConstantTable(document: SongCatalogDocument, level: ConstantTableLevel): ConstantTable {
  const version = CONSTANT_TABLE_VERSION
  const versionStart = document.versions.find((element) => element.version === version)?.releaseDate
  const charts: ConstantTableChart[] = []
  const releaseDates = new Map<ConstantTableChart, string>()
  const changes: ConstantTableChange[] = []

  for (const song of document.songs) {
    for (const sheet of song.sheets) {
      if (sheet.type !== TypeEnum.DX && sheet.type !== TypeEnum.STD) continue
      const estimated = sheet.level.endsWith(ESTIMATE_MARK)
      const sheetLevel = estimated ? sheet.level.slice(0, -ESTIMATE_MARK.length) : sheet.level
      // The value in the current version, by the same precedence as every other page (song pages, Best 50)
      const internalLevelValue = sheetLevelOn(sheet, { version }).internalLevelValue
      if (sheetLevel !== level || !(internalLevelValue > 0) || sheet.serverIds.length === 0) continue

      const chart: ConstantTableChart = {
        sheetId: sheet.id,
        songId: song.id,
        title: song.title,
        artist: song.artist,
        imageName: song.imageName,
        type: sheet.type,
        difficulty: sheet.difficulty,
        internalLevelValue,
        version: sheet.version,
        serverIds: sheet.serverIds,
        notes: sheet.noteCounts?.total ?? null,
        bpm: song.bpm ?? null,
        ratingSssPlus: calculateRatingAward(internalLevelValue, 100.5).ratingAwardValue,
        ratingSss: calculateRatingAward(internalLevelValue, 100).ratingAwardValue,
        href: buildSongHubChartPath({ songId: song.id, type: sheet.type, difficulty: sheet.difficulty }),
        ...(estimated ? { estimated: true as const } : {}),
      }
      charts.push(chart)
      if (sheet.releaseDate) releaseDates.set(chart, sheet.releaseDate)
      const from = previousLevelOf(sheet, version, versionStart, internalLevelValue)
      if (from !== null) changes.push({ chart, from, to: internalLevelValue })
    }
  }

  charts.sort(
    (a, b) =>
      b.internalLevelValue - a.internalLevelValue ||
      a.title.localeCompare(b.title) ||
      a.type.localeCompare(b.type) ||
      difficultyOrder.indexOf(a.difficulty) - difficultyOrder.indexOf(b.difficulty),
  )

  const groups: ConstantTableGroup[] = []
  for (const chart of charts) {
    const constant = chart.internalLevelValue.toFixed(1)
    const group = groups.at(-1)
    if (group?.constant === constant) group.charts.push(chart)
    else groups.push({ constant, charts: [chart] })
  }

  // Newest first within the level; only a release of the current version counts as "latest"
  let latestDate = ''
  for (const date of releaseDates.values()) if (date > latestDate) latestDate = date
  const latest =
    latestDate && (!versionStart || latestDate >= versionStart)
      ? { releaseDate: latestDate, charts: charts.filter((chart) => releaseDates.get(chart) === latestDate) }
      : null

  // Biggest moves first, then rises before drops, then the table's own order (deltas in tenths, so 0.1 ties)
  const tableOrder = new Map(charts.map((chart, index) => [chart, index]))
  const tenths = ({ from, to }: ConstantTableChange) => Math.round((to - from) * 10)
  changes.sort(
    (a, b) =>
      Math.abs(tenths(b)) - Math.abs(tenths(a)) ||
      tenths(b) - tenths(a) ||
      tableOrder.get(a.chart)! - tableOrder.get(b.chart)!,
  )

  return { level, chartCount: charts.length, groups, version, updatedAt: document.updatedAt, latest, changes }
}