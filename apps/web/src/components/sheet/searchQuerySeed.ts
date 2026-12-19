import type { CategoryEnum, SongCatalogDocument, VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog, LATEST_REGION_VERSIONS } from '@gekichumai/maimai-domain'
import { createSheetsSearchEngine, getFlattenedSheets, type FlattenedSheet } from '@/songs'
import { sheetMatchesDifficultyFilter } from '@/pages/sheetDifficultyFilter'
import { DEFAULT_SHEET_DIFFICULTIES } from './sheetDifficultyPreference'
import { buildSheetPath } from './sheetLinks'

export const SEARCH_QUERY_SEED_LIMIT = 20
export const SEARCH_QUERY_MAX_LENGTH = 100

export type SearchQuerySeedSheet = Pick<
  FlattenedSheet,
  | 'songId'
  | 'title'
  | 'artist'
  | 'type'
  | 'difficulty'
  | 'level'
  | 'internalLevelValue'
  | 'imageName'
  | 'version'
  | 'serverIds'
  | 'isLocked'
  | 'isTypeUtage'
> & {
  path: string
}

const toSearchQuerySeedSheet = (sheet: FlattenedSheet): SearchQuerySeedSheet => ({
  songId: sheet.songId,
  title: sheet.title,
  artist: sheet.artist,
  type: sheet.type,
  difficulty: sheet.difficulty,
  level: sheet.level,
  internalLevelValue: sheet.internalLevelValue,
  imageName: sheet.imageName,
  version: sheet.version,
  serverIds: sheet.serverIds,
  isLocked: sheet.isLocked,
  isTypeUtage: sheet.isTypeUtage,
  path: buildSheetPath({ songId: sheet.songId, type: sheet.type, difficulty: sheet.difficulty }),
})

const searchEngines = new WeakMap<SongCatalogDocument, Map<VersionEnum, ReturnType<typeof createSheetsSearchEngine>>>()

const getSearchEngine = (document: SongCatalogDocument, version: VersionEnum) => {
  let byVersion = searchEngines.get(document)
  if (!byVersion) {
    byVersion = new Map()
    searchEngines.set(document, byVersion)
  }
  const cachedSearchEngine = byVersion.get(version)
  if (cachedSearchEngine) return cachedSearchEngine

  const searchEngine = createSheetsSearchEngine({
    songs: document.songs,
    sheets: getFlattenedSheets(getSongCatalog(document, version)),
  })
  byVersion.set(version, searchEngine)
  return searchEngine
}

export const buildSearchQuerySeedSheets = (
  query: string,
  document: SongCatalogDocument,
  {
    version = LATEST_REGION_VERSIONS.jp,
    genre,
  }: {
    version?: VersionEnum
    /** The list's genre filter (`?genre=`): the seed rows stand in for its results, so they keep to that genre too */
    genre?: CategoryEnum
  } = {},
): SearchQuerySeedSheet[] => {
  if (query.length > SEARCH_QUERY_MAX_LENGTH) {
    throw new RangeError(`Search query must not exceed ${SEARCH_QUERY_MAX_LENGTH} characters`)
  }
  if (!query.trim()) return []

  const results = getSearchEngine(document, version)(query)
  // The rows stand in for the list's results, which start from the default difficulties as well as the URL genre
  const listed = results.filter(
    (sheet) => (!genre || sheet.category === genre) && sheetMatchesDifficultyFilter(sheet, DEFAULT_SHEET_DIFFICULTIES),
  )
  return listed.slice(0, SEARCH_QUERY_SEED_LIMIT).map(toSearchQuerySeedSheet)
}