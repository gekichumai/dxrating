import {
  calculateRatingAward,
  formatAchievementInt,
  fromAchievementInt,
  SCORE_COEFFICIENT_TABLE,
  toAchievementInt,
  type ComboFlag,
  type RatingRank,
  type StoredPlay,
} from '@gekichumai/maimai-domain'
import { Button, TextField } from '@mui/material'
import { type FC, useId, useMemo, useState } from 'react'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { isPracticeSheet, nextPracticeTarget } from '@/components/practice/model'
import { PracticeButton } from '@/components/practice/PracticeButton'
import { usePracticeMode } from '@/components/practice/usePractice'
import { RANK_LABELS } from '@/components/rating/RatingExplainer'
import { saveTypedScore } from '@/components/rating/saveTypedScore'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { useAppContext, useAppContextDXDataVersion } from '@/models/context/useAppContext'
import { useActiveSave } from '@/models/scores/ActiveSaveContext'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import type { WebScoreRepository } from '@/models/scores/ScoreRepository'
import { useScoreEntries, useScoreReadState, useScoreRepository } from '@/models/scores/useScoreRepository'
import { groupUserRecords } from '@/models/userRecords'
import { m } from '@/paraglide/messages'
import type { FlattenedSheet } from '@/songs'
import { ChartEntryExperiment } from './ChartEntryExperiment'

const parseAchievement = (text: string) => {
  const value = text.normalize('NFKC').trim().replace(',', '.')
  if (!/^(?:\d{1,3}(?:\.\d{0,4})?|\.\d{1,4})%?$/.test(value)) return null
  return toAchievementInt(value)
}

const rankLabel = (rank: RatingRank) => RANK_LABELS[rank] ?? rank.toUpperCase()

const Award: FC<{ achievement: number; level: number; comboFlag?: ComboFlag }> = ({
  achievement,
  level,
  comboFlag,
}) => {
  const locale = useLocale()
  const percent = fromAchievementInt(achievement)
  const award = calculateRatingAward(level, percent, comboFlag)
  // Several coefficient steps share one rank, including the step at 100.4999%.
  const next = SCORE_COEFFICIENT_TABLE.find(([border, , rank]) => border > percent && rank !== award.rank)
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 num text-sm">
      <span className="whitespace-nowrap">
        {m.sheet_details_achievementToRating_rating({}, { locale })}{' '}
        <strong className="display-num">{award.ratingAwardValue}</strong> · {rankLabel(award.rank)}
      </span>
      {next && (
        <span className="text-fg-2 whitespace-nowrap">
          → {rankLabel(next[2])} {next[0]}% (+{(next[0] - percent).toFixed(4)}%)
        </span>
      )}
    </div>
  )
}

type Undo = { repository: WebScoreRepository; previous?: StoredPlay; written: StoredPlay }

const canUndo = (repository: WebScoreRepository, undo: Undo) => {
  if (repository !== undo.repository) return false
  const { written } = undo
  const current = repository.entries().find((entry) => entry.sheetId === written.sheetId)
  if (repository.kind === 'local') return current === written
  // Sync rematerializes the cloud entry. A newer import always wins, even at the same achievement.
  return (
    current?.achievementRate === written.achievementRate &&
    current.comboFlag === written.comboFlag &&
    current.syncFlag === written.syncFlag &&
    current.dxScore === written.dxScore &&
    repository.get(written.sheetId)?.provenance?.source === 'manual'
  )
}

export const QuickScoreEntry: FC<{ sheet: FlattenedSheet }> = ({ sheet }) => {
  const { region, hydrated } = useAppContext()
  const version = useAppContextDXDataVersion()
  const { userId, saveId, decided } = useActiveSave()
  const mode = usePracticeMode()
  const { ready } = useScoreReadState()
  if (!isPracticeSheet(sheet, region, version)) return null

  // A draft and its undo belong to exactly one chart and save.
  const loaded = (mode === 'live' || mode === 'cloud-demo') && ready && decided && userId !== undefined
  const form = (
    <ScoreForm key={JSON.stringify([userId, saveId, region, version, sheet.id, mode])} sheet={sheet} loaded={loaded} />
  )
  if (import.meta.env.VITE_CHART_ENTRY_EXPERIMENT !== '1') return form
  if (!hydrated || mode === null) return null
  if (mode !== 'live') return form
  return (
    <ChartEntryExperiment key={sheet.id} eligible={loaded}>
      {form}
    </ChartEntryExperiment>
  )
}

const ScoreForm: FC<{ sheet: FlattenedSheet; loaded: boolean }> = ({ sheet, loaded }) => {
  const locale = useLocale()
  const heading = useId()
  const repository = useScoreRepository()
  const entries = useScoreEntries()
  const [input, setInput] = useState('')
  const [confirmed, setConfirmed] = useState<StoredPlay>()
  const [undo, setUndo] = useState<Undo>()
  const [warning, setWarning] = useState<'conflict' | 'temporary'>()
  const local = repository instanceof LocalScoreRepository ? repository : null
  const checkSave = () => {
    if (repository.entries() === entries && (!local || local.checkQuickEdit())) return true
    setWarning('conflict')
    setUndo(undefined)
    return false
  }

  // Local saves can contain duplicates. setManual replaces the first row, but the best may be on a later row.
  const { first, best } = useMemo(() => {
    const rows = loaded ? entries.filter((entry) => entry?.sheetId === sheet.id) : []
    const valid = rows.filter((row) => toAchievementInt(row.achievementRate) !== null)
    return { first: rows[0], best: groupUserRecords(valid, () => sheet).get(sheet.id)?.best }
  }, [entries, loaded, sheet])
  const current = best && toAchievementInt(best.achievementRate)
  const draft = parseAchievement(input)
  const invalid = input.trim() !== '' && draft === null
  const improves = draft !== null && (current == null || draft > current)
  const needsConsent = repository.kind === 'cloud' && first && repository.get(sheet.id)?.provenance?.source !== 'manual'
  const canSave = loaded && improves && (!needsConsent || confirmed === first)
  const preview = input.trim() === '' ? current : draft

  return (
    <MaterialSurface as="section" aria-labelledby={heading} className="flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={heading} className="section-title m-0">
          {m.song_hub_column_myScore({}, { locale })}
          {current != null && <span className="ml-2 num">{formatAchievementInt(current)}%</span>}
        </h2>
        <PracticeButton
          sheet={sheet}
          showTarget
          target={improves ? nextPracticeTarget(fromAchievementInt(draft)) : undefined}
        />
      </div>
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!canSave || draft === null || !checkSave()) return
          const entry = { ...first, sheetId: sheet.id, achievementRate: fromAchievementInt(draft) }
          const previous = saveTypedScore(repository, sheet, entry, 'chart')
          setWarning(local?.isTemporary ? 'temporary' : undefined)
          const written = repository.entries().find((row) => row.sheetId === sheet.id)
          setUndo(written ? { repository, previous, written } : undefined)
          setInput('')
          setConfirmed(undefined)
        }}
      >
        <div className="flex items-start gap-2">
          <TextField
            size="small"
            className="flex-1 min-w-0"
            label={m.ratingCalculator_addEntry_achievementRate({}, { locale })}
            disabled={!loaded}
            value={input}
            onChange={(event) => {
              setInput(event.target.value)
              setConfirmed(undefined)
            }}
            inputProps={{ inputMode: 'decimal', autoComplete: 'off' }}
            InputProps={{ endAdornment: '%' }}
            error={invalid}
            helperText={invalid ? m.quickScore_invalid({}, { locale }) : undefined}
            data-attr="chart-score-achievement"
          />
          <Button
            type="submit"
            variant="contained"
            className="!min-h-10"
            disabled={!canSave}
            data-attr="chart-score-save"
          >
            {m.quickScore_save({}, { locale })}
          </Button>
        </div>
        <div aria-live="polite" className="flex flex-col gap-1 empty:hidden">
          {preview != null && (
            <Award
              achievement={preview}
              level={sheet.internalLevelValue}
              comboFlag={draft === null ? best?.comboFlag : first?.comboFlag}
            />
          )}
          {draft !== null && !improves && (
            <span className="text-sm text-fg-2">{m.quickScore_bestOnly({}, { locale })}</span>
          )}
        </div>
        {needsConsent && improves && (
          <label className="flex items-start gap-2 text-sm text-fg-2">
            <input
              type="checkbox"
              checked={confirmed === first}
              onChange={(event) => setConfirmed(event.target.checked ? first : undefined)}
            />
            {m.quickScore_manual({}, { locale })}
          </label>
        )}
      </form>
      {loaded && warning && (
        <output className="text-sm text-fg-2">
          {warning === 'conflict' ? m.quickScore_conflict({}, { locale }) : m.practice_temporary({}, { locale })}
        </output>
      )}
      {loaded && undo && canUndo(repository, undo) && (
        <div className="flex items-center gap-2 text-sm">
          {!warning && <output className="text-status-positive">{m.quickScore_saved({}, { locale })}</output>}
          <Button
            type="button"
            size="small"
            data-attr="chart-score-undo"
            onClick={() => {
              if (!canUndo(repository, undo) || !checkSave()) return
              if (undo.previous) repository.setManual(undo.previous, 'typed')
              else repository.delete([sheet.id])
              setWarning(local?.isTemporary ? 'temporary' : undefined)
              setUndo(undefined)
              captureAnalyticsEvent('chart_score_undone', { action: undo.previous ? 'updated' : 'added' })
            }}
          >
            {m.quickScore_undo({}, { locale })}
          </Button>
        </div>
      )}
    </MaterialSurface>
  )
}