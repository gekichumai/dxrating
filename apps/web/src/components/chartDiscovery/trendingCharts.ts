import { DifficultyEnum, TypeEnum, type Sheet, type Song } from '@gekichumai/dxdata'
import type { SheetIdentity } from '@gekichumai/maimai-domain'
import { buildSongHubChartPath } from '@/components/sheet/sheetLinks'
import type { FlattenedSheet } from '@/songs'
import { sheetReleaseDateTimestamp } from '@/utils/dateFormatting'

export const TRENDING_CHART_LIMIT = 100

export type TrendingChartResult = {
  songId: string
  sheetType?: TypeEnum
  sheetDifficulty?: DifficultyEnum
}

export type TrendingChartLink = FlattenedSheet & { href: string }

const typeOrder = [TypeEnum.DX, TypeEnum.STD, TypeEnum.UTAGE, TypeEnum.UTAGE2P]
const difficultyOrder = [
  DifficultyEnum.ReMaster,
  DifficultyEnum.Master,
  DifficultyEnum.Expert,
  DifficultyEnum.Advanced,
  DifficultyEnum.Basic,
]

const isRatingEligibleType = (type: TypeEnum) => type !== TypeEnum.UTAGE && type !== TypeEnum.UTAGE2P

const compareRepresentativeSheets = (a: Sheet, b: Sheet) => {
  const ratingEligibleComparison = Number(isRatingEligibleType(b.type)) - Number(isRatingEligibleType(a.type))
  if (ratingEligibleComparison !== 0) return ratingEligibleComparison

  const levelComparison = b.internalLevelValue - a.internalLevelValue
  if (levelComparison !== 0) return levelComparison

  const difficultyComparison = difficultyOrder.indexOf(a.difficulty) - difficultyOrder.indexOf(b.difficulty)
  if (difficultyComparison !== 0) return difficultyComparison

  return typeOrder.indexOf(a.type) - typeOrder.indexOf(b.type)
}

const selectRepresentativeSheet = (result: TrendingChartResult, song: Song) => {
  if (result.sheetType && result.sheetDifficulty) {
    const exactSheet = song.sheets.find(
      (sheet) => sheet.type === result.sheetType && sheet.difficulty === result.sheetDifficulty,
    )
    if (exactSheet) return exactSheet
  }

  return [...song.sheets].sort(compareRepresentativeSheets)[0] ?? null
}

const toTrendingChartLink = (song: Song, sheet: Sheet): TrendingChartLink => {
  const { id: songId, sheets: _sheets, version: _songVersion, ...songFields } = song
  const identity = {
    songId,
    type: sheet.type,
    difficulty: sheet.difficulty,
  } as SheetIdentity
  const isTypeUtage = sheet.type === TypeEnum.UTAGE || sheet.type === TypeEnum.UTAGE2P

  return {
    ...songFields,
    ...sheet,
    songId,
    difficulty: sheet.difficulty,
    identity,
    isTypeUtage,
    isRatingEligible: !isTypeUtage,
    releaseDateTimestamp: sheetReleaseDateTimestamp(sheet.releaseDate),
    tags: [],
    href: buildSongHubChartPath(identity),
  }
}

const songsByIdCache = new WeakMap<readonly Song[], Map<string, Song>>()

const getSongsById = (songs: readonly Song[]) => {
  let songsById = songsByIdCache.get(songs)
  if (!songsById) {
    songsById = new Map(songs.map((song) => [song.id, song]))
    songsByIdCache.set(songs, songsById)
  }
  return songsById
}

export const buildTrendingChartLinks = (
  results: readonly TrendingChartResult[],
  songs: readonly Song[],
): TrendingChartLink[] => {
  if (results.length === 0) return []

  const songsById = getSongsById(songs)
  const seenChartHrefs = new Set<string>()

  return results
    .flatMap((result) => {
      const song = songsById.get(result.songId)
      if (!song) return []

      const sheet = selectRepresentativeSheet(result, song)
      if (!sheet) return []

      const chart = toTrendingChartLink(song, sheet)
      if (seenChartHrefs.has(chart.href)) return []

      seenChartHrefs.add(chart.href)
      return [chart]
    })
    .slice(0, TRENDING_CHART_LIMIT)
}