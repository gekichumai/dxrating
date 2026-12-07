import type { ScoreExportEntry } from '@gekichumai/maimai-domain'
import toast from 'react-hot-toast'
import type { PlayEntry } from '../../RatingCalculatorAddEntryForm'
import type { ScoreRecord, ScoreRepository } from '@/models/scores/ScoreRepository'
import { m } from '@/paraglide/messages'
import type { Locale } from '@/paraglide/runtime'

/**
 * Collects score entries from either a Cloud save (`ScoreRecord` with provenance + any unmapped entries)
 * or a Local save (`PlayEntry` with optional source/best50 hints).
 */
export function collectScoreExportEntries(
  repositoryKind: ScoreRepository['kind'],
  records: readonly ScoreRecord[],
  entries: readonly PlayEntry[],
): ScoreExportEntry[] {
  if (repositoryKind === 'cloud') {
    const bySheetId = new Map(records.map((record) => [record.sheetId, record]))
    const combined: ScoreExportEntry[] = [...records]
    for (const entry of entries) {
      if (!bySheetId.has(entry.sheetId)) {
        combined.push(entry)
      }
    }
    return combined
  }
  return [...entries]
}

export function saveExportFile({
  data,
  filename,
  mimeType,
  locale,
}: {
  data: string
  filename: string
  mimeType: string
  locale: Locale
}): void {
  const blob = new Blob([data], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)

  toast.success(m.ratingCalculator_io_export_toastSuccess({ name: filename }, { locale }))
}

export function announceExportSkipped(
  {
    skippedUtageCount = 0,
    skippedUnmappedCount = 0,
  }: {
    skippedUtageCount?: number
    skippedUnmappedCount?: number
  },
  locale: Locale,
): void {
  if (skippedUtageCount > 0) {
    toast(m.ratingCalculator_io_export_omittedUtage({ count: skippedUtageCount }, { locale }))
  }
  if (skippedUnmappedCount > 0) {
    toast(m.ratingCalculator_io_export_omittedUnmapped({ count: skippedUnmappedCount }, { locale }))
  }
}