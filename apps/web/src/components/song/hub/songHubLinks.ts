import { DifficultyEnum, type Song, type SongCatalogDocument, TypeEnum, type VersionEnum } from '@gekichumai/dxdata'
import {
  buildPlateCharts,
  calculateRatingAward,
  getPlateVersionGroups,
  type PlateKind,
  plateName,
} from '@gekichumai/maimai-domain'
import {
  buildConstantTable,
  CONSTANT_TABLE_LEVELS,
  type ConstantTableLevel,
  constantTableLevelOf,
} from '@/components/chartDiscovery/constantTables'
import { VERSION_PAGE_VERSIONS, versionSlug } from '@/components/chartDiscovery/versionPages'
import { DEFAULT_PLATE_REGION } from '@/components/plates/plateData'

/** Songs shown on each side of the song's chart in its internal level table */
export const SONG_HUB_NEIGHBOURS_PER_SIDE = 3

export type SongHubChartRef = {
  type: TypeEnum
  difficulty: DifficultyEnum
  /** One decimal, e.g. `13.7` */
  constant: string
}

export type SongHubNeighbour = SongHubChartRef & {
  songId: string
  title: string
}

export type SongHubPlateLink = {
  id: string
  names: { ja: string; zh: string }
}

/**
 * Where a song hub links into the rest of the site, computed in the route loader so the server render carries every
 * link: the internal level tables and version pages of its charts, the plates it counts toward, the songs next to
 * its main chart in the internal level table, and the chart rating that chart gives at SSS+.
 */
export type SongHubLinks = {
  constantLevels: ConstantTableLevel[]
  versions: VersionEnum[]
  plates: SongHubPlateLink[]
  /** The chart the rating line and the neighbours are about: the hardest Master, or the hardest chart */
  mainChart: (SongHubChartRef & { ratingSssPlus: number }) | null
  neighbours: SongHubNeighbour[]
}

type RankedSheet = Song['sheets'][number]

/** DX and Standard charts that are on some server and have an internal level: the ones the tables list */
const tabledSheets = (song: Song): RankedSheet[] =>
  song.sheets.filter(
    (sheet) =>
      (sheet.type === TypeEnum.DX || sheet.type === TypeEnum.STD) &&
      sheet.serverIds.length > 0 &&
      sheet.internalLevelValue > 0 &&
      constantTableLevelOf(sheet.level) !== null,
  )

const byInternalLevelDesc = (a: RankedSheet, b: RankedSheet) => b.internalLevelValue - a.internalLevelValue

const pickMainSheet = (sheets: readonly RankedSheet[]): RankedSheet | undefined => {
  const masters = sheets.filter((sheet) => sheet.difficulty === DifficultyEnum.Master)
  return [...(masters.length > 0 ? masters : sheets)].sort(byInternalLevelDesc)[0]
}

// A plate is linked by its 将 (極 where the group has no 将); 覇者 is left out, its group repeats 舞's songs
const LINKED_PLATE_KINDS: readonly PlateKind[] = ['sho', 'kiwami']

const platesOf = (song: Song): SongHubPlateLink[] =>
  getPlateVersionGroups(DEFAULT_PLATE_REGION).flatMap((group) => {
    const kind = LINKED_PLATE_KINDS.find((candidate) => group.kinds.includes(candidate))
    if (!kind || buildPlateCharts([song], group, DEFAULT_PLATE_REGION).length === 0) return []
    const plate = { group, kind, id: `${group.id}-${kind}` }
    return [{ id: plate.id, names: { ja: plateName(plate, 'ja'), zh: plateName(plate, 'zh') } }]
  })

/** At most this many version pages: a song's own version plus the ones that added a DX chart or a Re:MASTER */
const MAX_VERSION_LINKS = 3

const versionsOf = (song: Song): VersionEnum[] => {
  const versions = new Set<VersionEnum>(
    song.sheets
      .filter((sheet) => sheet.type === TypeEnum.DX || sheet.type === TypeEnum.STD)
      .map((sheet) => sheet.version),
  )
  // Oldest first: the version the song came in, then the versions that added charts to it
  return [...VERSION_PAGE_VERSIONS]
    .reverse()
    .filter((version) => versions.has(version) && versionSlug(version) !== null)
    .slice(0, MAX_VERSION_LINKS)
}

/** Up to `perSide` other songs on each side of a chart in its internal level table, highest internal level first */
const neighboursOf = (
  document: SongCatalogDocument,
  song: Song,
  main: RankedSheet,
  perSide: number,
): SongHubNeighbour[] => {
  const level = constantTableLevelOf(main.level)
  if (!level) return []
  const charts = buildConstantTable(document, level).groups.flatMap((group) => group.charts)
  const index = charts.findIndex((chart) => chart.sheetId === main.id)
  if (index === -1) return []

  const seen = new Set([song.id])
  const take = (from: number, step: 1 | -1) => {
    const picked: typeof charts = []
    for (let i = from; i >= 0 && i < charts.length && picked.length < perSide; i += step) {
      const chart = charts[i]
      if (seen.has(chart.songId)) continue
      seen.add(chart.songId)
      picked.push(chart)
    }
    return picked
  }
  const above = take(index - 1, -1).reverse()
  const below = take(index + 1, 1)

  return [...above, ...below].map((chart) => ({
    songId: chart.songId,
    title: chart.title,
    type: chart.type,
    difficulty: chart.difficulty,
    constant: chart.internalLevelValue.toFixed(1),
  }))
}

export function buildSongHubLinks(document: SongCatalogDocument, song: Song): SongHubLinks {
  const sheets = tabledSheets(song)
  const levels = new Set(sheets.map((sheet) => constantTableLevelOf(sheet.level)))
  const main = pickMainSheet(sheets)

  return {
    constantLevels: CONSTANT_TABLE_LEVELS.filter((level) => levels.has(level)),
    versions: versionsOf(song),
    plates: platesOf(song),
    mainChart: main
      ? {
          type: main.type,
          difficulty: main.difficulty,
          constant: main.internalLevelValue.toFixed(1),
          ratingSssPlus: calculateRatingAward(main.internalLevelValue, 100.5).ratingAwardValue,
        }
      : null,
    neighbours: main ? neighboursOf(document, song, main, SONG_HUB_NEIGHBOURS_PER_SIDE) : [],
  }
}