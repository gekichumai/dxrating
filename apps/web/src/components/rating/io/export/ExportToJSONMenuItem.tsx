import { ListItemIcon, ListItemText, MenuItem } from '@mui/material'
import type { FC } from 'react'
import IconMdiFile from '~icons/mdi/file'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { type RatingCalculatorEntry, useRatingEntries } from '../../useRatingEntries'
import { useScoreEntries } from '@/models/scores/useScoreRepository'
import { m } from '@/paraglide/messages'
import { saveExportFile } from './exportFile'

export const ExportToJSONMenuItem: FC<{ onClose?: () => void }> = ({ onClose }) => {
  const entries = useScoreEntries()
  const { isLoading, b15Entries, b35Entries } = useRatingEntries()
  const locale = useLocale()

  return (
    <>
      <MenuItem
        onClick={() => {
          saveExportFile({
            data: JSON.stringify(entries),
            filename: `dxrating.export-${new Date().toISOString()}.json`,
            mimeType: 'application/json',
            locale,
          })
          captureAnalyticsEvent('rating_exported', {
            format: 'json',
            scope: 'all',
            entry_count: entries.length,
          })
          onClose?.()
        }}
      >
        <ListItemIcon>
          <IconMdiFile />
        </ListItemIcon>
        <ListItemText>{m.ratingCalculator_io_export_toJson_allRecords({}, { locale })}</ListItemText>
      </MenuItem>

      <MenuItem
        disabled={isLoading}
        onClick={() => {
          const preprocess = (entry: RatingCalculatorEntry) => ({
            sheetId: entry.sheetId,
            achievementRate: entry.achievementRate,
          })

          const data = JSON.stringify([...b35Entries.map(preprocess), ...b15Entries.map(preprocess)])
          saveExportFile({
            data,
            filename: `dxrating.export-${new Date().toISOString()}.json`,
            mimeType: 'application/json',
            locale,
          })
          captureAnalyticsEvent('rating_exported', {
            format: 'json',
            scope: 'best_50',
            entry_count: b35Entries.length + b15Entries.length,
          })
          onClose?.()
        }}
      >
        <ListItemIcon>
          <IconMdiFile />
        </ListItemIcon>
        <ListItemText>{m.ratingCalculator_io_export_toJson_b50Records({}, { locale })}</ListItemText>
      </MenuItem>
    </>
  )
}