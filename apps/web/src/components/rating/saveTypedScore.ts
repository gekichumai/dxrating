import { achievementRateBand, captureAnalyticsEvent } from '@/lib/analytics'
import type { WebScoreRepository } from '@/models/scores/ScoreRepository'
import type { FlattenedSheet } from '@/songs'
import type { PlayEntry } from './RatingCalculatorAddEntryForm'

/** Both manual entry points write to the active save and count the same intentional action. */
export function saveTypedScore(
  repository: WebScoreRepository,
  sheet: FlattenedSheet | undefined,
  entry: PlayEntry,
  source: 'calculator' | 'chart',
) {
  const previous = repository.entries().find((row) => row.sheetId === entry.sheetId)
  repository.setManual(entry, 'typed')
  if (sheet) {
    captureAnalyticsEvent('rating_calculator_entry_saved', {
      source,
      action: previous ? 'updated' : 'added',
      achievement_rate_band: achievementRateBand(entry.achievementRate),
      entry_count: repository.entries().length,
      song_id: sheet.songId,
      sheet_type: sheet.type,
      sheet_difficulty: sheet.difficulty,
    })
  }
  return previous
}