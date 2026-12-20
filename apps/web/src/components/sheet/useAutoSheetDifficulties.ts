import type { DifficultyEnum } from '@gekichumai/dxdata'
import { calculateBest50 } from '@gekichumai/maimai-domain'
import { useMemo } from 'react'
import { useCompleteSongCatalog } from '@/catalog/CatalogContext'
import { useAppContext, useAppContextDXDataVersion } from '@/models/context/useAppContext'
import { useUserRecords } from '@/models/useUserRecords'
import { autoSheetDifficulties, DEFAULT_SHEET_DIFFICULTIES } from './sheetDifficultyPreference'

type Best50Input = Parameters<typeof calculateBest50>[0]

/**
 * The difficulties "Auto" shows a player with these scores (see autoSheetDifficulties): the default plus the lower
 * difficulties of the charts in their Best 50
 */
export const autoSheetDifficultiesOf = (scores: Best50Input): DifficultyEnum[] => {
  const { b15, b35 } = calculateBest50(scores)
  return autoSheetDifficulties([...b15, ...b35].map((entry) => entry.sheet.difficulty))
}

/**
 * The difficulties "Auto" shows this visitor, from the scores of the save in use: the browser's, or the signed-in
 * account's cloud save. Without scores, on the server and until the complete catalog has loaded, it is the default,
 * so the first client render matches the server's.
 */
export const useAutoSheetDifficulties = (): readonly DifficultyEnum[] => {
  const { ratingEntries } = useUserRecords()
  const catalog = useCompleteSongCatalog()
  const version = useAppContextDXDataVersion()
  const { region } = useAppContext()

  const key = useMemo(
    () =>
      catalog && ratingEntries.length > 0
        ? autoSheetDifficultiesOf({ catalog, version, region, entries: ratingEntries }).join(',')
        : null,
    [catalog, ratingEntries, version, region],
  )

  // The same array until the set itself changes: the filter form follows it by identity
  return useMemo(() => (key === null ? DEFAULT_SHEET_DIFFICULTIES : (key.split(',') as DifficultyEnum[])), [key])
}