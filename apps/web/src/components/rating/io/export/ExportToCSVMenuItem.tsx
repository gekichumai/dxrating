import { serializeScoresCsv } from '@gekichumai/maimai-domain'
import { ListItemIcon, ListItemText, MenuItem } from '@mui/material'
import type { FC } from 'react'
import IconMdiTable from '~icons/mdi/table'
import { useCompleteSongCatalog } from '@/catalog/CatalogContext'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { useAppContext, useAppContextDXDataVersion } from '@/models/context/useAppContext'
import { useScoreEntries, useScoreReadState, useScoreRepository } from '@/models/scores/useScoreRepository'
import { m } from '@/paraglide/messages'
import { announceExportSkipped, collectScoreExportEntries, saveExportFile } from './exportFile'

export const ExportToCSVMenuItem: FC<{ onClose?: () => void }> = ({ onClose }) => {
  const repository = useScoreRepository()
  const { records, ready } = useScoreReadState()
  const entries = useScoreEntries()
  const catalog = useCompleteSongCatalog()
  const version = useAppContextDXDataVersion()
  const { region } = useAppContext()
  const locale = useLocale()

  return (
    <MenuItem
      disabled={!catalog || !ready}
      onClick={() => {
        if (!catalog || !ready) return
        const exportEntries = collectScoreExportEntries(repository.kind, records, entries)
        const result = serializeScoresCsv(exportEntries, catalog, { version, region })
        const filename = `dxrating.export-${new Date().toISOString()}.csv`
        saveExportFile({
          data: result.csv,
          filename,
          mimeType: 'text/csv;charset=utf-8',
          locale,
        })
        announceExportSkipped({ skippedUnmappedCount: result.skippedUnmappedCount }, locale)
        captureAnalyticsEvent('rating_exported', {
          format: 'csv',
          scope: 'all',
          entry_count: result.exportedCount,
        })
        onClose?.()
      }}
    >
      <ListItemIcon>
        <IconMdiTable />
      </ListItemIcon>
      <ListItemText>{m.ratingCalculator_io_export_toCsv({}, { locale })}</ListItemText>
    </MenuItem>
  )
}