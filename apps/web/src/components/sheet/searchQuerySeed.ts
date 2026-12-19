import type { CategoryEnum, DifficultyEnum, SongCatalogDocument, VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog, LATEST_REGION_VERSIONS } from '@gekichumai/maimai-domain'
import { createSheetsSearchEngine, getFlattenedSheets, type FlattenedSheet } from '@/songs'
import { sheetMatchesDifficultyFilter } from '@/pages/sheetDifficultyFilter'
import { parseSheetFilterLink, type SheetFilterLinkSearch } from './sheetFilterLink'
import { DEFAULT_SHEET_DIFFICULTIES, SHEET_DIFFICULTIES } from './sheetDifficultyPreference'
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

/**
 * The difficulties the list starts on for this address, as far as the server can know them: a link's preset lists the
 * difficulties it names, or every difficulty when it names none (SheetSortFilter), and any other address starts on
 * the default. A visitor's own stored choice is only known in the browser.
 */
export const seedDifficultiesOf = (
  search: Partial<Record<keyof SheetFilterLinkSearch, unknown>>,
): readonly DifficultyEnum[] => {
  const preset = parseSheetFilterLink(search)
  return preset ? (preset.difficulties ?? SHEET_DIFFICULTIES) : DEFAULT_SHEET_DIFFICULTIES
}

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
    difficulties = DEFAULT_SHEET_DIFFICULTIES,
  }: {
    version?: VersionEnum
    /** The list's genre filter (`?genre=`): the seed rows stand in for its results, so they keep to that genre too */
    genre?: CategoryEnum
    /** The difficulties the list will start on: the default, or the ones a link's preset sets (seedDifficultiesOf) */
    difficulties?: readonly DifficultyEnum[]
  } = {},
): SearchQuerySeedSheet[] => {
  if (query.length > SEARCH_QUERY_MAX_LENGTH) {
    throw new RangeError(`Search query must not exceed ${SEARCH_QUERY_MAX_LENGTH} characters`)
  }
  if (!query.trim()) return []

  const results = getSearchEngine(document, version)(query)
  // The rows stand in for the list's results, which start from these difficulties as well as the URL genre
  const listed = results.filter(
    (sheet) => (!genre || sheet.category === genre) && sheetMatchesDifficultyFilter(sheet, difficulties),
  )
  return listed.slice(0, SEARCH_QUERY_SEED_LIMIT).map(toSearchQuerySeedSheet)
}