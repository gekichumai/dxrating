import { useSongCatalogLoader } from '@/catalog/CatalogContext'
import { loadLegacySongIds } from '@/catalog/legacySongIds'
import { normalizeAquaDxRows, type ProviderMusicIdMap } from '@gekichumai/maimai-domain'
import { ListItemIcon, ListItemText, MenuItem } from '@mui/material'
import type { FC } from 'react'
import toast from 'react-hot-toast'
import MdiEarthArrowDown from '~icons/mdi/earth-arrow-down'
import { useWebHaptics } from 'web-haptics/react'
import { useScoreRepository } from '@/models/scores/useScoreRepository'
import { importResultToPlayEntries } from './importResultToPlayEntries'
import { createRatingImportTracker } from '@/lib/analytics'
import {
  announceImportLeftOut,
  cloudImportErrorMessage,
  importFileEntries,
  impossibleScoreCount,
  impossibleScoresNotice,
} from './cloudImport'
import { m } from '@/paraglide/messages'
import { useLocale } from '@/i18n/LocaleProvider'
import { reportRejection } from '@/lib/rejections'

type AquaDxExportMusicDetail = {
  musicId: string | number
  level: number
  achievement: number
  comboStatus?: number | null
  syncStatus?: number | null
  playCount?: number | null
}

export const ImportFromAquaDxButtonListItem: FC<{
  onClose: () => void
}> = ({ onClose }) => {
  const locale = useLocale()
  const repository = useScoreRepository()
  const haptic = useWebHaptics()
  const loadCatalog = useSongCatalogLoader()

  return (
    <MenuItem
      onClick={() => {
        onClose()

        const input = document.createElement('input')
        input.type = 'file'
        input.accept = 'application/json'
        input.onchange = (event) => {
          const element = event.target as HTMLInputElement
          if (!element) return

          const file = element?.files ? element?.files[0] : undefined
          if (!file) return

          const reader = new FileReader()
          reader.onload = async (event) => {
            const data = event.target?.result
            if (!data) return
            if (typeof data !== 'string') return

            const analytics = createRatingImportTracker(repository.kind, 'aqua_dx')
            try {
              const musicIdMapJson = await import('@/assets/music-id-map.json')
              const musicIdMap = musicIdMapJson.default as ProviderMusicIdMap

              const aquaExportData = JSON.parse(data)
              const rows = Array.isArray(aquaExportData?.userMusicDetailList)
                ? aquaExportData.userMusicDetailList.map((musicDetail: AquaDxExportMusicDetail) => ({
                    musicId: musicDetail.musicId,
                    level: musicDetail.level,
                    achievement: musicDetail.achievement,
                    comboStatus: musicDetail.comboStatus,
                    syncStatus: musicDetail.syncStatus,
                    // a score with 0 plays is impossible (meta#82 R8)
                    playCount: musicDetail.playCount,
                  }))
                : []
              const importResult = normalizeAquaDxRows(await loadCatalog(), rows, musicIdMap, await loadLegacySongIds())
              const entries = importResultToPlayEntries(importResult)
              for (const warning of importResult.warnings) {
                console.warn('[ImportFromAquaDxButtonListItem]', warning.message, warning.row)
              }

              const result = await importFileEntries(repository, entries, { source: 'aqua-dx', mode: 'replace' })
              // `null`: the user cancelled the preview (local save) or the merge / clear-first choice (cloud save)
              if (!result) {
                analytics.failed('cancelled_by_user')
                toast(m.ratingCalculator_io_import_review_cancelled({}, { locale }), { id: 'import-review-cancelled' })
                return
              }
              analytics.succeeded(result.count, importResult.warnings.length)
              haptic.trigger('success')?.catch(reportRejection)
              // A cloud save counts what the server took, not what was sent
              toast.success(m.ratingCalculator_io_import_aquaDx_success({ count: result.count }, { locale }))
              announceImportLeftOut(result, locale, (message) => toast(message))
              // Impossible scores (meta#82) never reach the save: said apart from rows that failed
              const impossible = impossibleScoresNotice(impossibleScoreCount(importResult.warnings), locale)
              if (impossible) toast(impossible)
            } catch (error) {
              analytics.failed('invalid_file')
              console.error(error)
              toast.error(
                cloudImportErrorMessage(error, locale) ?? m.ratingCalculator_io_import_aquaDx_error({}, { locale }),
              )
            }
          }
          reader.readAsText(file)
        }
        input.click()
      }}
    >
      <ListItemIcon>
        <MdiEarthArrowDown />
      </ListItemIcon>
      <ListItemText>{m.ratingCalculator_io_import_aquaDx_title({}, { locale })}</ListItemText>
    </MenuItem>
  )
}