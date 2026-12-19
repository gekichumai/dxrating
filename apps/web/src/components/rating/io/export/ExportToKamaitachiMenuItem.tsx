import { serializeKamaitachiBatchManual } from '@gekichumai/maimai-domain'
import { ListItemIcon, ListItemText, MenuItem } from '@mui/material'
import type { FC } from 'react'
import MdiJson from '~icons/mdi/code-json'
import { useCompleteSongCatalog } from '@/catalog/CatalogContext'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { useScoreEntries, useScoreReadState, useScoreRepository } from '@/models/scores/useScoreRepository'
import { m } from '@/paraglide/messages'
import { announceExportSkipped, collectScoreExportEntries, saveExportFile } from './exportFile'

export const ExportToKamaitachiMenuItem: FC<{ onClose?: () => void }> = ({ onClose }) => {
  const repository = useScoreRepository()
  const { records, ready } = useScoreReadState()
  const entries = useScoreEntries()
  const catalog = useCompleteSongCatalog()
  const locale = useLocale()

  return (
    <MenuItem
      disabled={!catalog || !ready}
      onClick={() => {
        if (!catalog || !ready) return
        const exportEntries = collectScoreExportEntries(repository.kind, records, entries)
        const result = serializeKamaitachiBatchManual(exportEntries, catalog)
        const filename = `dxrating.kamaitachi-${new Date().toISOString()}.json`
        saveExportFile({
          data: result.json,
          filename,
          mimeType: 'application/json',
          locale,
        })
        announceExportSkipped(
          {
            skippedUtageCount: result.skippedUtageCount,
            skippedUnmappedCount: result.skippedUnmappedCount,
          },
          locale,
        )
        captureAnalyticsEvent('rating_exported', {
          format: 'kamaitachi_batch_manual',
          scope: 'all',
          entry_count: result.exportedCount,
        })
        onClose?.()
      }}
    >
      <ListItemIcon>
        <MdiJson />
      </ListItemIcon>
      <ListItemText>{m.ratingCalculator_io_export_toKamaitachi({}, { locale })}</ListItemText>
    </MenuItem>
  )
}