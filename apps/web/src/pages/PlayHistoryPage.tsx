import { type FC, type ReactNode, useMemo, useState } from 'react'
import { useCompleteSongCatalog } from '@/catalog/CatalogContext'
import { FilterChip } from '@/components/completion/TableChrome'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import {
  BandBarChart,
  DailyBarChart,
  HorizontalBarChart,
  ScatterChart,
  type BarDatum,
  type ScatterDatum,
} from '@/components/history/charts'
import {
  DEFAULT_PLAY_FILTER,
  JUDGEMENT_KEYS,
  PLAY_DIFFICULTIES,
  dailyPlayCounts,
  difficultySummary,
  highestAchievement,
  judgementTotals,
  levelScatter,
  matchesFilter,
  mostPlayedSongs,
  toPlayRow,
  type Difficulty,
  type JudgementKey,
  type PlayFilter,
  type PlayRow,
} from '@/components/history/playHistory'
import { usePlaylogs } from '@/components/history/usePlaylogs'
import { NoScoresState, ScorePageFrame, ScorePageHeader } from '@/components/scores/ScorePage'
import { useLocale } from '@/i18n/LocaleProvider'
import { reportRejection } from '@/lib/rejections'
import { DIFFICULTIES } from '@/models/difficulties'
import { useActiveSave } from '@/models/scores/ActiveSaveContext'
import { m } from '@/paraglide/messages'

const MAX_ACHIEVEMENT = 101

const JUDGEMENT_LABELS: Record<JudgementKey, typeof m.history_judgement_perfect> = {
  criticalPerfect: m.history_judgement_criticalPerfect,
  perfect: m.history_judgement_perfect,
  great: m.history_judgement_great,
  good: m.history_judgement_good,
  miss: m.history_judgement_miss,
}

const Panel: FC<{ title: string; children: ReactNode; className?: string }> = ({ title, children, className }) => (
  <MaterialSurface as="section" className={`section-stack p-4 ${className ?? ''}`}>
    <h2 className="section-title m-0">{title}</h2>
    {children}
  </MaterialSurface>
)

const Notice: FC<{ children: ReactNode }> = ({ children }) => <p className="m-0 text-sm text-fg-2">{children}</p>

const FilterPanel: FC<{
  filter: PlayFilter
  onChange: (filter: PlayFilter) => void
  shown: number
  total: number
}> = ({ filter, onChange, shown, total }) => {
  const locale = useLocale()
  const toggle = (difficulty: Difficulty) => {
    const difficulties = new Set(filter.difficulties)
    if (!difficulties.delete(difficulty)) difficulties.add(difficulty)
    onChange({ ...filter, difficulties })
  }
  const isDefault =
    filter.query === '' && filter.minAchievement === 0 && filter.difficulties.size === PLAY_DIFFICULTIES.length
  const label = 'flex flex-col gap-1.5 text-xs font-semibold text-fg-2'
  return (
    <MaterialSurface as="section" className="section-stack p-4 lg:sticky lg:top-4">
      <h2 className="section-title m-0">{m.history_filters({}, { locale })}</h2>
      <fieldset className="m-0 p-0 border-0 min-w-0 flex flex-col gap-1.5">
        <legend className="p-0 mb-1.5 text-xs font-semibold text-fg-2">
          {m.history_filterDifficulty({}, { locale })}
        </legend>
        <div className="flex flex-wrap gap-1.5">
          {PLAY_DIFFICULTIES.map((difficulty) => (
            <FilterChip
              key={difficulty}
              active={filter.difficulties.has(difficulty)}
              onClick={() => toggle(difficulty)}
              solid={DIFFICULTIES[difficulty].solid}
            >
              {DIFFICULTIES[difficulty].shortTitle}
            </FilterChip>
          ))}
        </div>
      </fieldset>
      <label className={label}>
        {m.history_filterSearch({}, { locale })}
        <input
          type="search"
          value={filter.query}
          placeholder={m.history_filterSearchPlaceholder({}, { locale })}
          onChange={(event) => onChange({ ...filter, query: event.target.value })}
          className="w-full min-h-9 px-3 rounded-[var(--radius-md)] border border-solid border-[var(--glass-border)] bg-surface/40 text-sm text-fg-1"
        />
      </label>
      <label className={label}>
        <span className="flex justify-between">
          {m.history_filterMinAchievement({}, { locale })}
          <span className="num text-fg-1">{filter.minAchievement.toFixed(1)}%</span>
        </span>
        <input
          type="range"
          min={0}
          max={MAX_ACHIEVEMENT}
          step={0.5}
          value={filter.minAchievement}
          onChange={(event) => onChange({ ...filter, minAchievement: Number(event.target.value) })}
          className="w-full accent-[var(--accent)]"
        />
      </label>
      <div className="flex items-center justify-between gap-2 text-xs text-fg-2">
        <output className="num">{m.history_shown({ shown, total }, { locale })}</output>
        {!isDefault && (
          <button
            type="button"
            onClick={() => onChange(DEFAULT_PLAY_FILTER)}
            className="link cursor-pointer border-0 bg-transparent p-0 text-xs"
          >
            {m.history_filterReset({}, { locale })}
          </button>
        )}
      </div>
    </MaterialSurface>
  )
}

const percent = (locale: string, value: number | null, digits = 4) =>
  value === null ? '' : `${value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: digits })}%`

const Dashboard: FC<{ rows: readonly PlayRow[] }> = ({ rows }) => {
  const locale = useLocale()
  const daily = useMemo(() => dailyPlayCounts(rows), [rows])
  const mostPlayed = useMemo(() => mostPlayedSongs(rows), [rows])
  const best = useMemo(() => highestAchievement(rows), [rows])
  const judgements = useMemo(() => judgementTotals(rows), [rows])
  const summary = useMemo(() => difficultySummary(rows), [rows])
  const points = useMemo(() => levelScatter(rows), [rows])
  const hasJudgements = rows.some((row) => row.judgements)

  const judgementData: BarDatum[] = JUDGEMENT_KEYS.map((key) => ({
    key,
    label: JUDGEMENT_LABELS[key]({}, { locale }),
    value: judgements[key],
  }))
  const difficultyData: BarDatum[] = summary.map((entry) => ({
    key: entry.difficulty,
    label: DIFFICULTIES[entry.difficulty].shortTitle,
    value: entry.plays,
    color: DIFFICULTIES[entry.difficulty].color,
  }))
  const scatterData: ScatterDatum[] = points.map((point) => ({
    id: point.id,
    x: point.internalLevel,
    y: point.achievement,
    color: DIFFICULTIES[point.difficulty].color,
    hollow: point.difficulty === PLAY_DIFFICULTIES[PLAY_DIFFICULTIES.length - 1],
    title: `${point.title} ${DIFFICULTIES[point.difficulty].title} ${point.internalLevel.toFixed(1)}, ${percent(locale, point.achievement)}`,
  }))
  const songData = (items: ReturnType<typeof mostPlayedSongs>): BarDatum[] =>
    items.map((item) => ({ key: item.key, label: item.title, value: item.value }))

  const th = 'px-3 py-2 font-semibold text-start whitespace-nowrap'
  const td = 'px-3 py-2 num text-end whitespace-nowrap'

  return (
    <div className="flex flex-col gap-[var(--rhythm-2)] min-w-0">
      <Panel title={m.history_daily({}, { locale })}>
        <DailyBarChart
          data={daily}
          locale={locale}
          label={m.history_daily({}, { locale })}
          yTitle={m.history_axisPlays({}, { locale })}
        />
      </Panel>

      <div className="grid gap-[var(--rhythm-2)] xl:grid-cols-2">
        <Panel title={m.history_mostPlayed({}, { locale })}>
          <HorizontalBarChart
            data={songData(mostPlayed)}
            label={m.history_mostPlayed({}, { locale })}
            formatValue={(value) => value.toLocaleString(locale)}
            formatTick={(value) => value.toLocaleString(locale)}
          />
        </Panel>
        <Panel title={m.history_highestAchievement({}, { locale })}>
          <HorizontalBarChart
            data={songData(best)}
            label={m.history_highestAchievement({}, { locale })}
            formatValue={(value) => percent(locale, value, 2)}
            formatTick={(value) => value.toLocaleString(locale)}
            fixedMax={MAX_ACHIEVEMENT}
          />
        </Panel>
      </div>

      <Panel title={m.history_judgement({}, { locale })}>
        {hasJudgements ? (
          <BandBarChart
            data={judgementData}
            locale={locale}
            label={m.history_judgement({}, { locale })}
            yTitle={m.history_axisCount({}, { locale })}
          />
        ) : (
          <Notice>{m.history_noJudgements({}, { locale })}</Notice>
        )}
      </Panel>

      <Panel title={m.history_byDifficulty({}, { locale })}>
        <BandBarChart
          data={difficultyData}
          locale={locale}
          label={m.history_byDifficulty({}, { locale })}
          yTitle={m.history_axisPlays({}, { locale })}
          height={220}
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead className="text-xs text-fg-2">
              <tr>
                <th scope="col" className={th}>
                  {m.history_colDifficulty({}, { locale })}
                </th>
                <th scope="col" className={`${th} text-end`}>
                  {m.history_colPlays({}, { locale })}
                </th>
                <th scope="col" className={`${th} text-end`}>
                  {m.history_colAverage({}, { locale })}
                </th>
                <th scope="col" className={`${th} text-end`}>
                  {m.history_colBest({}, { locale })}
                </th>
                <th scope="col" className={`${th} text-end`}>
                  {m.history_colUniqueSongs({}, { locale })}
                </th>
              </tr>
            </thead>
            <tbody>
              {summary.map((entry) => (
                <tr key={entry.difficulty} className="border-0 border-t border-solid border-[var(--glass-border)]">
                  <th scope="row" className="px-3 py-2 text-start whitespace-nowrap">
                    <span className="inline-flex items-center gap-2">
                      <span
                        aria-hidden
                        className="size-2.5 rounded-full"
                        style={{ backgroundColor: DIFFICULTIES[entry.difficulty].color }}
                      />
                      {DIFFICULTIES[entry.difficulty].title}
                    </span>
                  </th>
                  <td className={td}>{entry.plays.toLocaleString(locale)}</td>
                  <td className={td}>{percent(locale, entry.averageAchievement)}</td>
                  <td className={td}>{percent(locale, entry.bestAchievement)}</td>
                  <td className={td}>{entry.uniqueSongs.toLocaleString(locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title={m.history_levelAnalysis({}, { locale })}>
        {scatterData.length > 0 ? (
          <>
            <ScatterChart
              data={scatterData}
              label={m.history_levelAnalysis({}, { locale })}
              xTitle={m.history_axisLevel({}, { locale })}
              yTitle={m.history_axisAchievement({}, { locale })}
              formatX={(value) => value.toLocaleString(locale)}
              formatY={(value) => value.toLocaleString(locale)}
            />
            <ul className="m-0 p-0 list-none flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-2">
              {PLAY_DIFFICULTIES.map((difficulty) => (
                <li key={difficulty} className="flex items-center gap-1.5">
                  <svg aria-hidden width={10} height={10}>
                    <circle
                      cx={5}
                      cy={5}
                      r={4}
                      fill={
                        difficulty === PLAY_DIFFICULTIES[PLAY_DIFFICULTIES.length - 1]
                          ? 'none'
                          : DIFFICULTIES[difficulty].color
                      }
                      stroke={DIFFICULTIES[difficulty].color}
                      strokeWidth={1.5}
                    />
                  </svg>
                  {DIFFICULTIES[difficulty].title}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <Notice>{m.history_noLevels({}, { locale })}</Notice>
        )}
      </Panel>
    </div>
  )
}

export const PlayHistoryPage: FC = () => {
  const locale = useLocale()
  const { userId, saveId, decided } = useActiveSave()
  const catalog = useCompleteSongCatalog()
  const playlogs = usePlaylogs(userId, saveId)
  const [filter, setFilter] = useState<PlayFilter>(DEFAULT_PLAY_FILTER)

  const rows = useMemo(
    () => (catalog && playlogs.data ? playlogs.data.map((log) => toPlayRow(log, catalog.getById(log.sheetId))) : null),
    [catalog, playlogs.data],
  )
  const filtered = useMemo(() => rows?.filter((row) => matchesFilter(row, filter)) ?? [], [rows, filter])

  const state = (title: string, description: string, action?: ReactNode) => (
    <NoScoresState title={title} description={description} action={action} />
  )

  let body: ReactNode
  if (userId === undefined || !decided) {
    body = <Notice>{m.history_loading({}, { locale })}</Notice>
  } else if (userId === null) {
    body = state(m.history_signedOutTitle({}, { locale }), m.history_signedOut({}, { locale }))
  } else if (!saveId) {
    body = state(m.history_noSaveTitle({}, { locale }), m.history_noSave({}, { locale }))
  } else if (playlogs.isError) {
    body = state(
      m.history_errorTitle({}, { locale }),
      m.history_error({}, { locale }),
      <button
        type="button"
        onClick={() => {
          playlogs.refetch().catch(reportRejection)
        }}
        className="link cursor-pointer border-0 bg-transparent p-0 font-semibold"
      >
        {m.history_retry({}, { locale })}
      </button>,
    )
  } else if (!rows) {
    body = (
      <MaterialSurface className="p-4">
        <output className="text-sm text-fg-2">{m.history_loading({}, { locale })}</output>
      </MaterialSurface>
    )
  } else if (rows.length === 0) {
    body = state(m.history_emptyTitle({}, { locale }), m.history_empty({}, { locale }))
  } else {
    body = (
      <div className="grid gap-[var(--rhythm-2)] lg:grid-cols-[16rem_minmax(0,1fr)] items-start">
        <FilterPanel filter={filter} onChange={setFilter} shown={filtered.length} total={rows.length} />
        {filtered.length > 0 ? (
          <Dashboard rows={filtered} />
        ) : (
          <MaterialSurface className="p-4">
            <Notice>{m.history_noMatches({}, { locale })}</Notice>
          </MaterialSurface>
        )}
      </div>
    )
  }

  return (
    <ScorePageFrame width="me">
      <ScorePageHeader title={m.history_title({}, { locale })} description={m.history_intro({}, { locale })} />
      {body}
    </ScorePageFrame>
  )
}