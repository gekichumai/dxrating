import { calculateBest50 } from '@gekichumai/maimai-domain'
import { useMemo } from 'react'
import { useCompleteSongCatalog } from '@/catalog/CatalogContext'
import { useAppContext, useAppContextDXDataVersion } from '@/models/context/useAppContext'
import { useUserRecords } from '@/models/useUserRecords'
import { type AutoSheetFilters, autoSheetFilters, DEFAULT_AUTO_SHEET_FILTERS } from './sheetDifficultyPreference'

type Best50Input = Parameters<typeof calculateBest50>[0]

/** What "Auto" shows a player with these scores (see autoSheetFilters), from the charts of their Best 50 */
export const autoSheetFiltersOf = (scores: Best50Input): AutoSheetFilters => {
  const { b15, b35 } = calculateBest50(scores)
  return autoSheetFilters([...b15, ...b35].map((entry) => entry.sheet))
}

/**
 * What "Auto" shows this visitor, from the scores of the save in use: the browser's, or the signed-in account's cloud
 * save. Without scores, on the server and until the complete catalog has loaded, it is the default, so the first
 * client render matches the server's.
 */
export const useAutoSheetFilters = (): AutoSheetFilters => {
  const { ratingEntries } = useUserRecords()
  const catalog = useCompleteSongCatalog()
  const version = useAppContextDXDataVersion()
  const { region } = useAppContext()

  const key = useMemo(
    () =>
      catalog && ratingEntries.length > 0
        ? JSON.stringify(autoSheetFiltersOf({ catalog, version, region, entries: ratingEntries }))
        : null,
    [catalog, ratingEntries, version, region],
  )

  // The same object until what it says changes: the filter form follows it by identity
  return useMemo(() => (key === null ? DEFAULT_AUTO_SHEET_FILTERS : (JSON.parse(key) as AutoSheetFilters)), [key])
}