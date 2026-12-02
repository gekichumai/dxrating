import { coverUrl } from '@gekichumai/dxdata'
import clsx from 'clsx'
import { type FC, type ReactNode, startTransition, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import MdiArrowRight from '~icons/mdi/arrow-right'
import MdiCheckCircle from '~icons/mdi/check-circle'
import MdiViewGrid from '~icons/mdi/view-grid'
import MdiViewList from '~icons/mdi/view-list'
import {
  CONSTANT_TABLE_LEVELS,
  constantTablePath,
  type ConstantTable,
} from '@/components/chartDiscovery/constantTables'
import {
  Breadcrumb,
  DIFFICULTY_SHORT,
  difficultyTextClassName,
  difficultyTextStyle,
  SegmentedNav,
  segmentedItem,
  segmentedTrack,
  useHorizontalOverflow,
} from '@/components/completion/TableChrome'
import { CompletionBadges } from '@/components/completion/CompletionBadges'
import { CompletionToolbar } from '@/components/completion/CompletionToolbar'
import { useCompletionOverlay } from '@/components/completion/useCompletionOverlay'
import { getSheetTitleLabel } from '@/components/song/sheetDisplay'
import { DIFFICULTIES } from '@/models/difficulties'
import type { SupportedLocale } from '@/setup/locale'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { InternalLink } from '@/components/global/InternalLink'
import { afterNextPaint } from '@/utils/afterNextPaint'
import { formatCalendarDate, utcDayOf } from '@/utils/dateFormatting'

export const constantTableRange = (table: ConstantTable) => ({
  max: table.groups[0]?.constant ?? '-',
  min: table.groups.at(-1)?.constant ?? '-',
})

const LevelNav: FC<{ current?: string }> = ({ current }) => {
  const locale = useLocale()

  return (
    <SegmentedNav
      label={m.constants_otherLevels({}, { locale })}
      items={CONSTANT_TABLE_LEVELS.map((level) => ({
        key: level,
        href: constantTablePath(level),
        label: `Lv.${level}`,
        current: level === current,
      }))}
    />
  )
}

/** Fragment of an internal level's section, the target of the jump links in both views */
const constantAnchor = (constant: string) => `c${constant.replace('.', '-')}`

type ConstantChart = ConstantTable['groups'][number]['charts'][number]

/** A chart's internal level as text, with the estimate mark when the catalog has not confirmed it */
const constantText = (chart: ConstantChart, locale: SupportedLocale) => {
  const value = chart.internalLevelValue.toFixed(1)
  return chart.estimated ? `${value} (${m.constants_estimated({}, { locale })})` : value
}

/** What a chart is in words: title, chart and internal level (a jacket's alt text, a tile's tooltip) */
const chartLabel = (chart: ConstantChart, locale: SupportedLocale) =>
  `${chart.title} ${getSheetTitleLabel(chart, locale)} ${constantText(chart, locale)}`

/** Marks an internal level that is an estimate; quiet, so it never competes with the value it qualifies */
const EstimateMark: FC<{ locale: SupportedLocale; className?: string }> = ({ locale, className }) => (
  <span
    className={clsx(
      'inline-block rounded-[var(--radius-xs)] border border-solid border-[var(--glass-border)] px-1 text-[0.625rem] font-medium leading-normal text-fg-2',
      className,
    )}
  >
    {m.constants_estimated({}, { locale })}
  </span>
)

const ConstantGroupTable: FC<{
  constant: string
  total: number
  charts: ConstantChart[]
  overlay: ReturnType<typeof useCompletionOverlay>
  locale: SupportedLocale
}> = ({ constant, total, charts, overlay, locale }) => {
  const { ref, overflowing, scrolled } = useHorizontalOverflow<HTMLDivElement>()
  const number = useMemo(() => new Intl.NumberFormat(locale), [locale])
  // Only when the table actually scrolls: the song column stays put, on an opaque tint of the glass
  const sticky = overflowing
    ? `sticky left-0 z-1 bg-[color-mix(in_oklab,var(--accent)_5%,rgb(var(--surface-rgb)))] ${scrolled ? 'shadow-[1px_0_0_var(--glass-border)]' : ''}`
    : ''
  const headingId = `constant-${constant}`

  return (
    <section
      aria-labelledby={headingId}
      id={constantAnchor(constant)}
      className="glass w-full overflow-hidden scroll-mt-2"
    >
      <div className="flex items-baseline justify-between gap-2 px-4 py-2 border-b border-b-solid border-[var(--glass-border)]">
        <h2 id={headingId} className="section-title m-0 num">
          {m.constants_group({ constant }, { locale })}
        </h2>
        <span className="text-xs text-fg-2 num">{m.constants_groupCount({ count: total }, { locale })}</span>
      </div>
      <div ref={ref} className="scroll-fade-x scroll-fade-x-end-only overflow-x-auto [overscroll-behavior-x:contain]">
        <table className="w-full text-sm border-collapse">
          <thead className="text-xs text-fg-2 text-left">
            <tr>
              <th className={`px-4 py-1 font-normal ${sticky}`}>{m.constants_col_song({}, { locale })}</th>
              <th className="px-2 py-1 font-normal hidden sm:table-cell">{m.constants_col_chart({}, { locale })}</th>
              <th className="px-2 py-1 font-normal hidden sm:table-cell">{m.constants_col_version({}, { locale })}</th>
              <th className="px-2 py-1 font-normal text-right hidden sm:table-cell">
                {m.constants_col_notes({}, { locale })}
              </th>
              <th className="pl-2 pr-4 sm:pr-2 py-1 font-normal text-right">{m.constants_col_sssp({}, { locale })}</th>
              <th className="px-4 py-1 font-normal text-right hidden sm:table-cell">
                {m.constants_col_sss({}, { locale })}
              </th>
              {overlay.active && (
                <th className="pl-2 pr-4 py-1 font-normal text-right">{m.completion_colMine({}, { locale })}</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-black/5">
            {charts.map((chart) => {
              const done = overlay.active && overlay.statusOf(chart.sheetId) === 'done'
              const ink = difficultyTextStyle(chart.difficulty)
              return (
                <tr
                  key={chart.href}
                  className={done ? 'bg-[color-mix(in_oklab,var(--status-positive)_7%,transparent)]' : undefined}
                >
                  <td className={`px-4 py-1.5 ${sticky}`}>
                    <InternalLink
                      href={chart.href}
                      lang="ja"
                      className="text-fg-1 font-semibold no-underline hover:underline underline-offset-2 [overflow-wrap:anywhere]"
                    >
                      {chart.title}
                    </InternalLink>
                    <div lang="ja" className="text-xs text-fg-2 [overflow-wrap:anywhere]">
                      {chart.artist}
                    </div>
                    <div className={`sm:hidden text-xs font-semibold ${difficultyTextClassName}`} style={ink}>
                      {getSheetTitleLabel(chart, locale)}
                      {chart.estimated && <EstimateMark locale={locale} className="ml-1.5 align-middle" />}
                    </div>
                  </td>
                  <td
                    className={`px-2 py-1.5 whitespace-nowrap font-semibold hidden sm:table-cell ${difficultyTextClassName}`}
                    style={ink}
                  >
                    {getSheetTitleLabel(chart, locale)}
                    {chart.estimated && <EstimateMark locale={locale} className="ml-1.5 align-middle" />}
                  </td>
                  <td className="px-2 py-1.5 text-xs text-fg-2 hidden sm:table-cell">{chart.version}</td>
                  <td className="px-2 py-1.5 text-right num hidden sm:table-cell">
                    {chart.notes === undefined || chart.notes === null ? '–' : number.format(chart.notes)}
                  </td>
                  <td className="pl-2 pr-4 sm:pr-2 py-1.5 text-right num">{chart.ratingSssPlus}</td>
                  <td className="px-4 py-1.5 text-right num hidden sm:table-cell">{chart.ratingSss}</td>
                  {overlay.active && (
                    <td className="pl-2 pr-4 py-1.5 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        {done && (
                          <>
                            <MdiCheckCircle className="size-4 shrink-0 text-emerald-700" aria-hidden />
                            <span className="sr-only">{m.completion_statusDoneSr({}, { locale })}</span>
                          </>
                        )}
                        <CompletionBadges record={overlay.records.get(chart.sheetId)?.best} />
                      </span>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** `grid` (album art, the default) or `table` (one row per chart, with notes and ratings); kept in `?view=` */
type ConstantTableView = 'grid' | 'table'
const VIEW_QUERY_PARAM = 'view'

/**
 * The view, client-only like the completion target: the server and first client render are always the grid, so the
 * edge-cached HTML is the same for everyone; `?view=table` switches after mount.
 */
function useConstantTableView() {
  const [view, setViewState] = useState<ConstantTableView>('grid')
  useEffect(() => {
    if (new URL(window.location.href).searchParams.get(VIEW_QUERY_PARAM) === 'table') setViewState('table')
  }, [])
  const setView = (next: ConstantTableView) => {
    setViewState(next)
    const url = new URL(window.location.href)
    if (next === 'grid') url.searchParams.delete(VIEW_QUERY_PARAM)
    else url.searchParams.set(VIEW_QUERY_PARAM, next)
    window.history.replaceState(window.history.state, '', url)
  }
  return [view, setView] as const
}

const TYPE_SHORT: Partial<Record<ConstantChart['type'], string>> = { dx: 'DX', std: 'STD' }

const ConstantTile: FC<{
  chart: ConstantChart
  overlay: ReturnType<typeof useCompletionOverlay>
  locale: SupportedLocale
}> = ({ chart, overlay, locale }) => {
  const done = overlay.active && overlay.statusOf(chart.sheetId) === 'done'
  const difficulty = DIFFICULTIES[chart.difficulty]
  const label = chartLabel(chart, locale)
  const record = overlay.active ? overlay.records.get(chart.sheetId)?.best : undefined

  return (
    <li className="min-w-0">
      <InternalLink
        href={chart.href}
        title={label}
        className="group flex min-w-0 flex-col gap-1 no-underline text-fg-1"
      >
        <span
          className={clsx(
            'relative block aspect-square overflow-hidden rounded-[var(--radius-md)] outline outline-1 -outline-offset-1 outline-black/10 bg-black/6',
            'transition-transform duration-[var(--duration-fast)] ease-[var(--ease-out)] group-hover:-translate-y-0.5 group-focus-visible:-translate-y-0.5',
            done && 'ring-2 ring-[var(--status-positive)] ring-offset-1 ring-offset-transparent',
          )}
        >
          {/* The alt names the chart, so image search can tell one jacket tile from another */}
          <img
            src={coverUrl(chart.songId)}
            width={190}
            height={190}
            alt={label}
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
          {/* The difficulty along the bottom edge, and as a short label so it never rests on colour alone */}
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-1" style={{ background: difficulty?.color }} />
          <span aria-hidden className="absolute left-1 top-1 flex gap-0.5 text-[0.625rem] font-bold leading-none">
            {/* Short in every locale: a tile is too narrow for でらっくす / スタンダード */}
            <span className="rounded-[var(--radius-xs)] bg-[rgb(0_0_0/0.7)] px-1 py-0.5 text-white">
              {TYPE_SHORT[chart.type] ?? chart.type}
            </span>
            <span
              className="rounded-[var(--radius-xs)] px-1 py-0.5 text-white"
              style={{ background: difficulty?.solid }}
            >
              {DIFFICULTY_SHORT[chart.difficulty]}
            </span>
          </span>
          {chart.estimated && (
            <span aria-hidden className="absolute right-1 top-1 leading-none">
              <span className="rounded-[var(--radius-xs)] bg-[rgb(0_0_0/0.7)] px-1 py-0.5 text-[0.625rem] font-bold text-white">
                {m.constants_estimated({}, { locale })}
              </span>
            </span>
          )}
          {done && (
            <MdiCheckCircle
              aria-hidden
              className="absolute bottom-1.5 right-1 size-4 rounded-full bg-white text-[var(--status-positive)]"
            />
          )}
        </span>
        {/* The jacket's alt already names the chart for screen readers */}
        <span
          aria-hidden
          lang="ja"
          className="truncate text-xs font-medium leading-tight group-hover:underline underline-offset-2"
        >
          {chart.title}
        </span>
        {done && <span className="sr-only">{m.completion_statusDoneSr({}, { locale })}</span>}
        {overlay.active && (
          <span className="-mt-0.5 flex min-h-5 [&>span]:justify-start [&>span]:gap-0.5 [&_span]:text-[0.625rem]">
            <CompletionBadges record={record} />
          </span>
        )}
      </InternalLink>
    </li>
  )
}

const ConstantGroupGrid: FC<{
  constant: string
  total: number
  charts: ConstantChart[]
  overlay: ReturnType<typeof useCompletionOverlay>
  locale: SupportedLocale
}> = ({ constant, total, charts, overlay, locale }) => {
  const headingId = `constant-${constant}`

  return (
    <section aria-labelledby={headingId} className="section-stack scroll-mt-2" id={constantAnchor(constant)}>
      <div className="glass-thin sticky top-1 z-2 mx-[var(--sticky-inline-inset)] flex items-baseline justify-between gap-2 px-3 py-1.5">
        <h2 id={headingId} className="section-title m-0 num">
          {m.constants_group({ constant }, { locale })}
        </h2>
        <span className="text-xs text-fg-2 num">{m.constants_groupCount({ count: total }, { locale })}</span>
      </div>
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))] gap-x-2 gap-y-2.5 p-0 sm:grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] lg:grid-cols-[repeat(auto-fill,minmax(6rem,1fr))]">
        {charts.map((chart) => (
          <ConstantTile key={chart.href} chart={chart} overlay={overlay} locale={locale} />
        ))}
      </ul>
    </section>
  )
}

const ViewToggle: FC<{ view: ConstantTableView; onChange: (view: ConstantTableView) => void }> = ({
  view,
  onChange,
}) => {
  const locale = useLocale()
  const options = [
    { value: 'grid' as const, icon: MdiViewGrid, label: m.constants_view_grid({}, { locale }) },
    { value: 'table' as const, icon: MdiViewList, label: m.constants_view_table({}, { locale }) },
  ]
  return (
    <fieldset className={`${segmentedTrack} m-0 min-w-0 flex-nowrap`}>
      <legend className="sr-only">{m.constants_view_label({}, { locale })}</legend>
      {options.map(({ value, icon: Icon, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          onClick={() => onChange(value)}
          className={clsx(segmentedItem(view === value), 'cursor-pointer gap-1.5 border-0 font-inherit')}
        >
          <Icon aria-hidden className="size-4" />
          {label}
        </button>
      ))}
    </fieldset>
  )
}

/** Jump links to each internal level, so a long level (13, 13+) is quick to move around */
const ConstantJumpNav: FC<{ constants: string[] }> = ({ constants }) => {
  const locale = useLocale()
  return (
    <nav aria-label={m.constants_jumpLabel({}, { locale })} className={`${segmentedTrack} min-w-0`}>
      {constants.map((constant) => (
        <a key={constant} href={`#${constantAnchor(constant)}`} className={clsx(segmentedItem(false), 'num !px-2')}>
          {constant}
        </a>
      ))}
    </nav>
  )
}

/** About one screen of tiles: what a client navigation to a level renders inside the tap */
const FIRST_RENDER_CHARTS = 48

const subscribeNothing = () => () => {}

/**
 * The type of the latest navigation ('push', 'replace', 'traverse', 'reload'), where the browser has the Navigation
 * API; the same-document navigations of the router (pushState, Back) fire its navigate event too
 */
let lastNavigationType: string | undefined
type NavigationLike = {
  addEventListener: (type: 'navigate', listener: (event: { navigationType: string }) => void) => void
}
if (typeof window !== 'undefined' && 'navigation' in window) {
  ;(window as unknown as { navigation: NavigationLike }).navigation.addEventListener('navigate', (event) => {
    lastNavigationType = event.navigationType
  })
}
/**
 * Only after a link (push/replace): Back and Forward restore the scroll position right after the render, which needs
 * the whole page. With no Navigation API, or before its first event, everything renders at once, as before.
 */
const linkNavigation = () => lastNavigationType === 'push' || lastNavigationType === 'replace'

/**
 * How many of a level's groups to render. A level has up to ~600 charts, and a client navigation (the level links,
 * Back) rendered all of them inside the tap (~500-650ms at 4x CPU): after a link it now renders the groups up to
 * about one screen of charts, and the rest in the task after that paint. A server render and its hydration render
 * every group, so the HTML (edge-cached) and the first client render match.
 */
function useProgressiveGroupCount(table: ConstantTable): number {
  // false while hydrating (React uses the server snapshot), true when the page mounts on a client navigation
  const clientMount = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  )
  const firstCount = () => {
    let charts = 0
    const index = table.groups.findIndex((group) => (charts += group.charts.length) >= FIRST_RENDER_CHARTS)
    return index === -1 ? table.groups.length : index + 1
  }
  const startCount = () => (linkNavigation() ? firstCount() : table.groups.length)
  const [shown, setShown] = useState(() => ({ table, count: clientMount ? startCount() : table.groups.length }))
  // Another level in the same page (the level links, Back): start again
  let count = shown.count
  if (shown.table !== table) {
    count = startCount()
    setShown({ table, count })
  }

  useEffect(() => {
    if (count >= table.groups.length) return undefined
    return afterNextPaint(() => startTransition(() => setShown({ table, count: table.groups.length })))
  }, [count, table])

  return count
}

/** One chart in the updates block: a small jacket, the title and chart, and what is new about it on the right */
const UpdateRow: FC<{ chart: ConstantChart; locale: SupportedLocale; children: ReactNode }> = ({
  chart,
  locale,
  children,
}) => (
  <li className="min-w-0">
    <InternalLink href={chart.href} className="group flex min-w-0 items-center gap-2.5 py-1 no-underline text-fg-1">
      {/* Decorative: the title is right next to it */}
      <img
        src={coverUrl(chart.songId)}
        width={36}
        height={36}
        alt=""
        loading="lazy"
        decoding="async"
        className="size-9 shrink-0 rounded-[var(--radius-sm)] object-cover outline outline-1 -outline-offset-1 outline-black/10 bg-black/6"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span lang="ja" className="truncate text-sm font-medium group-hover:underline underline-offset-2">
          {chart.title}
        </span>
        <span
          className={`truncate text-xs font-semibold ${difficultyTextClassName}`}
          style={difficultyTextStyle(chart.difficulty)}
        >
          {getSheetTitleLabel(chart, locale)}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1 text-sm num">{children}</span>
    </InternalLink>
  </li>
)

/**
 * What is new at this level: the charts released last (in the current version) and the internal levels that changed
 * from the previous version. Built from the catalog alone, so it is the same for everyone and safe to edge-cache.
 */
const ConstantTableUpdates: FC<{ table: ConstantTable; locale: SupportedLocale }> = ({ table, locale }) => {
  const { latest, changes } = table
  if (!latest && changes.length === 0) return null
  const list = 'm-0 grid list-none grid-cols-1 gap-x-6 p-0 sm:grid-cols-2 lg:grid-cols-3'

  return (
    <section aria-labelledby="constant-updates" className="glass w-full px-4 py-3">
      <div className="section-stack">
        <h2 id="constant-updates" className="section-title m-0">
          {m.constants_latest_title({}, { locale })}
        </h2>
        {latest && (
          <div className="flex flex-col gap-1">
            <h3 className="m-0 text-xs font-semibold text-fg-2">
              <time dateTime={latest.releaseDate}>
                {m.constants_latest_added({ date: formatCalendarDate(latest.releaseDate, locale) }, { locale })}
              </time>
            </h3>
            <ul className={list}>
              {latest.charts.map((chart) => (
                <UpdateRow key={chart.href} chart={chart} locale={locale}>
                  {chart.estimated && <EstimateMark locale={locale} />}
                  <span>{chart.internalLevelValue.toFixed(1)}</span>
                </UpdateRow>
              ))}
            </ul>
          </div>
        )}
        {changes.length > 0 && (
          <div className="flex flex-col gap-1">
            <h3 className="m-0 text-xs font-semibold text-fg-2">
              {m.constants_latest_changed({ version: table.version }, { locale })}
            </h3>
            <ul className={list}>
              {changes.map(({ chart, from, to }) => (
                <UpdateRow key={chart.href} chart={chart} locale={locale}>
                  <span className="text-fg-2">{from.toFixed(1)}</span>
                  <MdiArrowRight aria-hidden className="size-3.5 text-fg-2" />
                  <span className="sr-only">→</span>
                  <span className="font-semibold">{to.toFixed(1)}</span>
                </UpdateRow>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}

export const ConstantTablePage: FC<{ table: ConstantTable }> = ({ table }) => {
  const locale = useLocale()
  const range = constantTableRange(table)
  // Client-only: the server HTML (edge-cached) never contains the visitor's records
  const overlay = useCompletionOverlay(table)
  const [view, setView] = useConstantTableView()
  const groupCount = useProgressiveGroupCount(table)
  const updatedDay = utcDayOf(table.updatedAt)

  return (
    <div className="flex-container w-full max-w-7xl px-4 pb-global">
      <div className="page-stack">
        <header className="w-full page-header">
          <Breadcrumb
            items={[
              { href: '/constants', label: m.constants_breadcrumb({}, { locale }) },
              { label: `Lv.${table.level}` },
            ]}
          />
          <h1 className="page-title m-0 [word-break:auto-phrase]">
            {m.constants_title({ level: table.level, version: table.version }, { locale })}
          </h1>
          <p className="page-description m-0">
            {m.constants_intro({ level: table.level, count: table.chartCount, ...range }, { locale })}
            {updatedDay && (
              <>
                {' '}
                <time dateTime={updatedDay} className="whitespace-nowrap">
                  {m.constants_updated({ date: formatCalendarDate(updatedDay, locale) }, { locale })}
                </time>
              </>
            )}
          </p>
          <LevelNav current={table.level} />
        </header>

        <ConstantTableUpdates table={table} locale={locale} />

        {/* The controls for the table are one group (12px apart), then a full pause before the first level */}
        <div className="section-stack">
          <CompletionToolbar table={table} overlay={overlay} />
          <div className="flex flex-wrap items-start justify-between gap-2">
            <ConstantJumpNav constants={table.groups.map((group) => group.constant)} />
            <ViewToggle view={view} onChange={setView} />
          </div>
        </div>

        {table.groups.slice(0, groupCount).map((group) => {
          const charts = group.charts.filter((chart) => overlay.isVisible(chart.sheetId))
          if (charts.length === 0) return null
          const Group = view === 'grid' ? ConstantGroupGrid : ConstantGroupTable
          return (
            <Group
              key={group.constant}
              constant={group.constant}
              total={group.charts.length}
              charts={charts}
              overlay={overlay}
              locale={locale}
            />
          )
        })}
      </div>
    </div>
  )
}

export type ConstantTableSummary = {
  level: (typeof CONSTANT_TABLE_LEVELS)[number]
  count: number
  min: string
  max: string
}

export const ConstantTableIndexPage: FC<{ tables: ConstantTableSummary[] }> = ({ tables }) => {
  const locale = useLocale()

  return (
    <div className="flex-container w-full max-w-5xl px-4 pb-global">
      <div className="page-stack">
        <header className="page-header">
          <Breadcrumb items={[{ label: m.constants_breadcrumb({}, { locale }) }]} />
          <h1 className="page-title m-0 [word-break:auto-phrase]">{m.constants_index_title({}, { locale })}</h1>
          <p className="page-description m-0">{m.constants_index_intro({}, { locale })}</p>
        </header>
        <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3 list-none p-0 m-0">
          {tables.map((table) => (
            <li key={table.level}>
              <InternalLink
                href={constantTablePath(table.level)}
                className="glass block h-full p-4 no-underline text-fg-1 transition-shadow duration-[var(--duration-fast)] ease-[var(--ease-out)] hover:shadow-[var(--shadow-1-hover)]"
              >
                <div className="text-xl font-semibold">
                  {m.constants_index_level({ level: table.level }, { locale })}
                </div>
                <div className="text-xs text-fg-2 num">
                  {table.min === table.max
                    ? m.constants_index_levelCountSingle({ count: table.count, value: table.min }, { locale })
                    : m.constants_index_levelCount(table, { locale })}
                </div>
              </InternalLink>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}