import { coverUrl } from '@gekichumai/dxdata'
import { DifficultyLevelBadge, SheetTypeBadge } from '@/components/scores/ScoreBadges'
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Paper,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  styled,
  useMediaQuery,
} from '@mui/material'
import {
  type Row,
  type SortDirection,
  type SortingState,
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table'
import clsx from 'clsx'
import { type FC, type ReactNode, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  type ItemProps,
  type ScrollerProps,
  type TableBodyProps,
  type TableComponents,
  type TableProps,
  TableVirtuoso,
} from 'react-virtuoso'
import IconMdiArrowUp from '~icons/mdi/arrow-up'
import IconMdiChevronDown from '~icons/mdi/chevron-down'
import IconMdiTrashCan from '~icons/mdi/trash-can'
import { RecordProvenanceIcon } from '../components/cloud-save/ProvenanceBadge'
import { CloudMigrationPrompt } from '../components/cloud-save/CloudMigrationPrompt'
import {
  type ComboFlag,
  type PlayEntry,
  RatingCalculatorAddEntryForm,
  type SyncFlag,
} from '../components/rating/RatingCalculatorAddEntryForm'
import { RatingCalculatorStatistics } from '../components/rating/RatingCalculatorStatistics'
import { RATING_ADD_ENTRY_ID, RatingOnboarding } from '../components/rating/RatingOnboarding'
import { ClearButton } from '../components/rating/io/ClearButton'
import { ExportMenu } from '../components/rating/io/ExportMenu'
import { NetImportSettingsButton } from '../components/rating/io/import/NetImportSettingsButton'
import { ImportMenu } from '../components/rating/io/ImportMenu'
import { ImportUndoBanner } from '../components/rating/io/import/ImportUndoBanner'
import { RenderToOneShotImageButton } from '../components/rating/io/export/RenderToOneShotImageButton'
import { useRatingEntries, useRatingView } from '../components/rating/useRatingEntries'
import { Link, useNavigate } from '@tanstack/react-router'
import { DxScoreProgressText } from '../components/scores/DxScoreProgressText'
import { SheetListItem, SheetListItemContent } from '../components/sheet/SheetListItem'
import { useScoreEntries, useScoreRepository } from '../models/scores/useScoreRepository'
import { type ActiveSave, hasActiveSaveSelection, useActiveSave } from '../models/scores/ActiveSaveContext'
import { achievementRateBand, captureAnalyticsEvent } from '../lib/analytics'
import { type FlattenedSheet, useSheets } from '../songs'
import type { Rating } from '../utils/rating'
import type { NextRatingTarget } from '@gekichumai/maimai-domain'
import { COMPLETION_TARGET_LABELS } from '@/components/completion/completion'
import { switchFocusRing } from '../components/rating/focusRing'
import { DailyPuzzleRatingEntry } from '@/components/daily/DailyPuzzleRatingEntry'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import type { LocalizedString } from '@/paraglide/runtime'
import { browserStorage } from '@/utils/persisted'

export interface Entry {
  sheet: FlattenedSheet
  rating: Rating | null
  sheetId: string
  achievementRate: number
  comboFlag?: ComboFlag
  syncFlag?: SyncFlag
  /** The DX score of the play, when the source reports one */
  dxScore?: number
  includedIn: 'b15' | 'b35' | null
  /** The next step up in the B50 for this chart; null when nothing adds a point (or it is a duplicate play) */
  nextTarget?: NextRatingTarget | null
}

/** Row heights in px: denser on desktop, where the table has the width to keep each row on one line */
const ROW_HEIGHTS = { base: 88, desktop: 56 } as const

/** The desktop breakpoint of rating-table.css; keep the two in sync */
const DESKTOP_QUERY = '(min-width: 1024px)'

const columnHelper = createColumnHelper<Entry>()

/** Bucket first, then rating: the B50 order */
const DEFAULT_SORTING: SortingState = [
  { id: 'includedIn', desc: true },
  { id: 'rating', desc: true },
]

const isDefaultSorting = (sorting: SortingState) =>
  sorting.length === DEFAULT_SORTING.length &&
  sorting.every((sort, index) => sort.id === DEFAULT_SORTING[index]?.id && sort.desc === DEFAULT_SORTING[index]?.desc)

/**
 * Whether the local save is the visitor's save for this load: no cloud save is active, and none can still open (the
 * decision is made, or no cloud save is chosen in this browser)
 */
const isLocalSaveFinal = ({ kind, decided }: Pick<ActiveSave, 'kind' | 'decided'>) =>
  kind === 'local' && (decided || !hasActiveSaveSelection(browserStorage('local')))

const RatingCalculatorRowActions: FC<{
  entry: PlayEntry
}> = ({ entry }) => {
  const repository = useScoreRepository()
  const { data: sheets } = useSheets()
  const [dialogOpen, setDialogOpen] = useState(false)
  const entries = useScoreEntries()
  const locale = useLocale()

  const handleClick = useCallback(() => {
    repository.delete([entry.sheetId])
  }, [repository, entry.sheetId])

  const sheet = useMemo(() => sheets?.find((sheet) => sheet.id === entry.sheetId), [sheets, entry.sheetId])

  return (
    <>
      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{m.ratingCalculator_table_removeDialog_title({}, { locale })}</DialogTitle>
        <DialogContent>{sheet && <SheetListItemContent sheet={sheet} />}</DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)}>
            {m.ratingCalculator_table_removeDialog_cancel({}, { locale })}
          </Button>

          <Button
            color="error"
            variant="contained"
            onClick={() => {
              setDialogOpen(false)
              handleClick()
              captureAnalyticsEvent('rating_calculator_remove_entry_button_clicked', {
                entry_count_before: entries.length,
                sheet_id: entry.sheetId,
              })
            }}
          >
            {m.ratingCalculator_table_removeDialog_remove({}, { locale })}
          </Button>
        </DialogActions>
      </Dialog>

      <IconButton
        size="small"
        aria-label={`${m.ratingCalculator_table_removeDialog_remove({}, { locale })} ${sheet?.title ?? ''}`}
        className="rating-row-remove"
        onClick={() => setDialogOpen(true)}
      >
        <IconMdiTrashCan />
      </IconButton>
    </>
  )
}

const TransparentPaper = styled(Paper)(() => ({
  backgroundColor: 'transparent',
  boxShadow: 'none',
}))

export const RatingCalculator = () => {
  const entries = useScoreEntries()
  const repository = useScoreRepository()
  const { data: sheets } = useSheets()
  const [showOnlyB50, setShowOnlyB50] = useState(false)
  const ratingView = useRatingView()
  const navigate = useNavigate()
  const locale = useLocale()
  const activeSave = useActiveSave()

  const { allEntries } = useRatingEntries()

  const onSubmit = useCallback(
    (entry: PlayEntry) => {
      // The saved entries, not the resolved ones: those are empty while the catalog loads
      const existingEntry = entries.find((existingEntry) => existingEntry.sheetId === entry.sheetId)
      repository.setManual(entry, 'typed')

      const sheet = sheets?.find((sheet) => sheet.id === entry.sheetId)
      if (sheet) {
        captureAnalyticsEvent('rating_calculator_entry_saved', {
          action: existingEntry ? 'updated' : 'added',
          achievement_rate_band: achievementRateBand(entry.achievementRate),
          entry_count: existingEntry ? entries.length : entries.length + 1,
          song_id: sheet.songId,
          sheet_type: sheet.type,
          sheet_difficulty: sheet.difficulty,
        })
      }
    },
    [entries, repository, sheets],
  )

  const isEmpty = entries.length === 0 && allEntries.length === 0

  // Before the complete catalog has loaded, only the empty state renders: its onboarding needs no chart data, and it is
  // the largest text of a first visit, so waiting for the catalog's download held LCP back by seconds. Records need the
  // catalog for their statistics and rows, so a visitor with records still waits; the local save is read
  // synchronously, so they never see the onboarding first. An empty local save that a cloud save chosen in this
  // browser may still replace waits for the catalog too, as before
  if (!sheets && (!isEmpty || !isLocalSaveFinal(activeSave))) return null

  // No saved record at all: one onboarding panel and the add form, without the zero-filled statistics or the export,
  // delete and view controls, which need records. Everything comes back with the first record.
  if (isEmpty) {
    return (
      // No bottom padding of its own: the explainer below is the page's last content and carries pb-global
      <div className="rating-calculator rating-calculator--empty page-gutter py-4">
        <RatingOnboarding />
        <ImportUndoBanner />
        <div id={RATING_ADD_ENTRY_ID} className="glass rating-records w-full">
          {/* Rendered while the catalog loads too (its chart field disabled), so its height never changes (CLS) */}
          <RatingCalculatorAddEntryForm onSubmit={onSubmit} />
        </div>
      </div>
    )
  }

  return (
    // No bottom padding of its own: the explainer below is the page's last content and carries pb-global
    <div className="rating-calculator flex-container w-full">
      <div className="rating-overview">
        <section className="glass rating-summary px-4 py-3" aria-labelledby="rating-breakdown-title">
          <RatingCalculatorStatistics titleId="rating-breakdown-title" />
        </section>

        <div className="rating-tools">
          <section className="glass w-full px-4 py-3" aria-labelledby="rating-records-title">
            <h2 id="rating-records-title" className="section-title m-0">
              {allEntries?.length
                ? m.ratingCalculator_autoSave_savedRecords({ count: allEntries.length }, { locale })
                : m.ratingCalculator_autoSave_title({}, { locale })}
            </h2>

            <div className="rating-oneshot mt-2">
              <RenderToOneShotImageButton />
            </div>

            <div className="rating-io-actions mt-2">
              <ImportMenu />
              <NetImportSettingsButton />
              <ExportMenu />
              <ClearButton />
            </div>

            {/* Signed in with cloud save on: the offer to back the local save up (never automatic) */}
            <CloudMigrationPrompt />
          </section>
          <ImportUndoBanner />
          <DailyPuzzleRatingEntry />
        </div>
      </div>

      <div className="glass rating-records w-full">
        <div
          className="rating-table-controls"
          role="group"
          aria-label={m.ratingCalculator_quickActions_title({}, { locale })}
        >
          <FormControlLabel
            control={
              <Switch
                sx={switchFocusRing}
                checked={showOnlyB50}
                onChange={() => {
                  const enabled = !showOnlyB50
                  setShowOnlyB50(enabled)
                  captureAnalyticsEvent('rating_calculator_view_changed', {
                    setting: 'show_only_b50',
                    enabled,
                  })
                }}
              />
            }
            label={m.ratingCalculator_quickActions_showOnlyB50({}, { locale })}
          />

          <FormControlLabel
            control={
              <Switch
                sx={switchFocusRing}
                checked={ratingView === 'ap50'}
                onChange={() => {
                  const enabled = ratingView !== 'ap50'
                  navigate({ to: '/rating', search: enabled ? { view: 'ap50' } : {}, replace: true })
                  captureAnalyticsEvent('rating_calculator_view_changed', { setting: 'ap50', enabled })
                }}
              />
            }
            label={m.ratingCalculator_quickActions_ap50({}, { locale })}
          />

          <Button component={Link} to="/me/records" size="small" variant="text">
            {m.toplists_entryLink({}, { locale })}
          </Button>
        </div>
        {ratingView === 'ap50' && (
          <Alert severity="info" className="mb-2">
            {m.ratingCalculator_quickActions_ap50Hint({}, { locale })}
          </Alert>
        )}
        <RatingCalculatorAddEntryForm onSubmit={onSubmit} />
        {/* Saved records whose charts the catalog no longer has resolve to no rows; the column headers would only
            frame an empty table */}
        {allEntries.length > 0 ? (
          <RatingCalculatorTableContent showOnlyB50={showOnlyB50} />
        ) : (
          <div className="w-full text-sm py-8 px-4 text-center">
            {m.ratingCalculator_table_noEntries({}, { locale })}
          </div>
        )}
      </div>
    </div>
  )
}

const RatingCalculatorIncludedInCell: FC<{
  row: Row<Entry>
}> = memo(({ row }) => {
  const { includedIn, comboFlag, syncFlag } = row.original
  if (!includedIn && !comboFlag && !syncFlag) return null

  return (
    <span className="rating-bucket-stack">
      {includedIn && (
        <span
          className={clsx(
            'rating-bucket-badge inline-block num w-12 leading-none py-1.5 rounded-[var(--radius-sm)] text-center text-xs font-semibold select-none',
            // A pale fill with a deep label of the same hue (>=4.5:1); both ends mirror on the dark theme
            includedIn === 'b15' && 'bg-amber-100 text-amber-900',
            includedIn === 'b35' && 'bg-cyan-100 text-cyan-900',
          )}
        >
          {includedIn.toUpperCase()}
        </span>
      )}
      {/* Phones have no combo and sync columns: the lamps stack under the bucket, which says how the record counts,
          and the chart cell keeps its room for a two-line title */}
      {(comboFlag || syncFlag) && (
        <span className="rating-mobile-flags">
          <RatingCalculatorComboFlagCell row={row} />
          <RatingCalculatorSyncFlagCell row={row} />
        </span>
      )}
    </span>
  )
})
RatingCalculatorIncludedInCell.displayName = 'memo(RatingCalculatorIncludedInCell)'

// Pale fills with deep labels of the same hue (>=4.5:1 at 12px); the adaptive palette mirrors both on the dark theme.
// Labels are the shared ones (completion.ts), so a sync lamp reads FDX here as everywhere else
const COMBO_FLAG_CONFIG: Record<NonNullable<ComboFlag>, { label: string; className: string; rank: number }> = {
  fc: { label: COMPLETION_TARGET_LABELS.fc, className: 'bg-green-100 text-green-800', rank: 1 },
  fcp: { label: COMPLETION_TARGET_LABELS.fcp, className: 'bg-green-200 text-green-900', rank: 2 },
  ap: { label: COMPLETION_TARGET_LABELS.ap, className: 'bg-amber-100 text-amber-800', rank: 3 },
  app: { label: COMPLETION_TARGET_LABELS.app, className: 'bg-amber-200 text-amber-900', rank: 4 },
}

const SYNC_FLAG_CONFIG: Record<NonNullable<SyncFlag>, { label: string; className: string; rank: number }> = {
  sync: { label: 'SYNC', className: 'bg-sky-100 text-sky-800', rank: 1 },
  fs: { label: COMPLETION_TARGET_LABELS.fs, className: 'bg-blue-100 text-blue-800', rank: 2 },
  fsp: { label: 'FS+', className: 'bg-blue-200 text-blue-900', rank: 3 },
  fsd: { label: COMPLETION_TARGET_LABELS.fsd, className: 'bg-fuchsia-100 text-fuchsia-800', rank: 4 },
  fsdp: { label: COMPLETION_TARGET_LABELS.fsdp, className: 'bg-fuchsia-200 text-fuchsia-900', rank: 5 },
}

// The same 24px box as the B15/B35 badge, so the badges in a row share a height and a centre line. Badges take the
// --radius-sm token (tokens.css), not a pill
const FlagPill: FC<{ label: string; className: string }> = ({ label, className }) => (
  <span
    className={clsx(
      'inline-flex items-center justify-center h-6 min-w-12 px-2 rounded-[var(--radius-sm)] text-xs font-semibold leading-none select-none',
      className,
    )}
  >
    {label}
  </span>
)

const RatingCalculatorComboFlagCell: FC<{
  row: Row<Entry>
}> = memo(({ row }) => {
  const { comboFlag } = row.original
  if (!comboFlag) return null
  return <FlagPill label={COMBO_FLAG_CONFIG[comboFlag].label} className={COMBO_FLAG_CONFIG[comboFlag].className} />
})
RatingCalculatorComboFlagCell.displayName = 'memo(RatingCalculatorComboFlagCell)'

const RatingCalculatorSyncFlagCell: FC<{
  row: Row<Entry>
}> = memo(({ row }) => {
  const { syncFlag } = row.original
  if (!syncFlag) return null
  return <FlagPill label={SYNC_FLAG_CONFIG[syncFlag].label} className={SYNC_FLAG_CONFIG[syncFlag].className} />
})
RatingCalculatorSyncFlagCell.displayName = 'memo(RatingCalculatorSyncFlagCell)'

const RatingChartCell: FC<{ row: Row<Entry> }> = ({ row }) => {
  const { sheet, achievementRate } = row.original
  return (
    <SheetListItem
      sheet={sheet}
      className="rating-chart-link"
      analytics={{ source: 'rating_calculator' }}
      SheetDialogContentProps={{ currentAchievementRate: achievementRate }}
    >
      <img className="rating-chart-cover" src={coverUrl(sheet.songId)} alt="" loading="lazy" width={40} height={40} />
      <span className="rating-chart-copy">
        <span className="rating-chart-title" title={sheet.title} lang="ja" translate="no">
          {sheet.title}
        </span>
        {/* The shared two-tone pill (difficulty | level) and type badge, as on the top lists; desktop has a column of
            its own for the level, so the pill keeps only its difficulty half there */}
        <span className="rating-chart-meta">
          <DifficultyLevelBadge
            difficulty={sheet.difficulty}
            level={sheetLevelLabel(sheet)}
            levelClassName="rating-chart-meta-level"
          />
          <SheetTypeBadge type={sheet.type} />
          <span aria-hidden className="rating-chart-meta-narrow-level num">
            {sheetLevelLabel(sheet)}
          </span>
        </span>
      </span>
    </SheetListItem>
  )
}

const sheetLevelLabel = (sheet: FlattenedSheet) =>
  sheet.isTypeUtage ? sheet.level : (sheet.internalLevelValue?.toFixed(1) ?? sheet.level)

const RatingCalculatorInternalLevelCell: FC<{
  row: Row<Entry>
}> = ({ row }) => <span className="num">{sheetLevelLabel(row.original.sheet)}</span>

const RatingCalculatorDxScoreCell: FC<{
  row: Row<Entry>
}> = ({ row }) => {
  const { dxScore, sheet } = row.original
  const total = sheet.noteCounts.total
  return <DxScoreProgressText dxScore={dxScore} max={total ? total * 3 : null} />
}

const RatingCalculatorAchievementRateCell: FC<{
  row: Row<Entry>
}> = ({ row }) => (
  <>
    <span className="num">{row.original.achievementRate.toFixed(4)}%</span>
    {/* Cloud saves only: where the score came from */}
    <RecordProvenanceIcon sheetId={row.original.sheetId} className="rating-provenance-icon ms-1" />
  </>
)

const RATING_COLUMN_IDS = [
  'chart',
  'includedIn',
  'comboFlag',
  'syncFlag',
  'internalLevel',
  'dxScore',
  'achievementRate',
  'rating',
  'actions',
]

const RatingCalculatorTable: FC<TableProps> = ({ children, style, ...props }) => (
  <Table
    {...props}
    size="small"
    className="rating-table"
    style={{ ...style, tableLayout: 'fixed', borderCollapse: 'separate' }}
  >
    <colgroup>
      {RATING_COLUMN_IDS.map((id) => (
        <col key={id} className={`rating-col--${id}`} />
      ))}
    </colgroup>
    {children}
  </Table>
)

function RatingCalculatorTableBody({ ref, ...props }: TableBodyProps & { ref?: React.Ref<HTMLTableSectionElement> }) {
  return <TableBody {...props} ref={ref} />
}

const RatingCalculatorTableRow: FC<ItemProps<Row<Entry>>> = ({ item, ...props }) => (
  <TableRow {...props} className="rating-table-row num" data-bucket={item.original.includedIn ?? 'none'} />
)

function RatingCalculatorScroller({ ref, ...props }: ScrollerProps & { ref?: React.Ref<HTMLDivElement> }) {
  return <TableContainer component={TransparentPaper} {...props} ref={ref} sx={{ overflow: 'clip' }} />
}

const RatingCalculatorRatingCell: FC<{
  row: Row<Entry>
}> = ({ row }) => <span className="num">{row.original.rating ? row.original.rating.ratingAwardValue : '-'}</span>

/**
 * Desktop: under the rating, the lowest achievement that adds a point to the B50 total (or "AP" once the score is
 * capped). The tooltip, also read out, spells out the step and the AP value.
 */
const RatingCalculatorNextTarget: FC<{
  row: Row<Entry>
}> = ({ row }) => {
  const locale = useLocale()
  const target = row.original.nextTarget
  if (!target) return null
  const parts = [
    target.next
      ? m.ratingCalculator_table_nextTarget_next(
          {
            achievement: target.next.achievement.toFixed(4),
            rating: target.next.rating,
            gain: target.next.gain,
          },
          { locale },
        )
      : null,
    target.allPerfect
      ? m.ratingCalculator_table_nextTarget_ap(
          {
            rating: target.allPerfect.rating,
            gain: target.allPerfect.gain,
          },
          { locale },
        )
      : null,
  ].filter((part): part is LocalizedString => part !== null)
  const description = parts.join(' · ')
  return (
    <span className="rating-next-target num" title={description}>
      <IconMdiArrowUp aria-hidden className="rating-next-target-icon" />
      <span aria-hidden>{target.next ? `${target.next.achievement.toFixed(4)}%` : 'AP'}</span>
      <span className="sr-only">{description}</span>
    </span>
  )
}

const RatingCalculatorTableRowContent: FC<{
  row: Row<Entry>
}> = ({ row }) => {
  return (
    <>
      {row.getVisibleCells().map((cell) => {
        return (
          <TableCell
            key={cell.id}
            {...(
              cell.column.columnDef.meta as {
                cellProps?: Record<string, unknown>
              }
            )?.cellProps}
            className={`rating-col--${cell.column.id}`}
          >
            {flexRender(cell.column.columnDef.cell, cell.getContext())}
          </TableCell>
        )
      })}
    </>
  )
}

/**
 * A column header: the label, then a small chevron in the text colour when the column is sorted. The priority number
 * is a superscript, shown only for a multi-column sort other than the default order. An unsorted sortable column
 * shows a faint chevron on hover and focus only.
 */
const RatingTableSortButton: FC<{
  label: ReactNode
  canSort: boolean
  sorted: false | SortDirection
  priority: number | null
  /** Draw the priority superscript; screen readers hear the priority either way */
  showPriority: boolean
  /** A secondary key of the default order: drawn like an unsorted column */
  quiet: boolean
  onClick?: (event: unknown) => void
}> = ({ label, canSort, sorted, priority, showPriority, quiet, onClick }) => {
  const locale = useLocale()
  const shownSorted = quiet ? false : sorted
  return (
    <button
      type="button"
      className="rating-table-sort"
      data-sorted={shownSorted || undefined}
      disabled={!canSort}
      onClick={onClick}
    >
      <span className="rating-table-sort-label">{label}</span>
      {canSort && (
        <span className="rating-table-sort-indicator" aria-hidden="true">
          <IconMdiChevronDown className={clsx('rating-table-sort-chevron', shownSorted === 'asc' && 'rotate-180')} />
          {shownSorted && showPriority && priority !== null && (
            <sup className="rating-table-sort-priority">{priority}</sup>
          )}
        </span>
      )}
      {sorted && priority !== null && (
        <span className="sr-only">{m.ratingCalculator_table_sortPriority({ n: priority }, { locale })}</span>
      )}
    </button>
  )
}

function RatingCalculatorTableContent({ showOnlyB50 }: { showOnlyB50: boolean }) {
  const { allEntries } = useRatingEntries()
  const locale = useLocale()

  const [sorting, setSorting] = useState<SortingState>(DEFAULT_SORTING)
  const defaultSorting = isDefaultSorting(sorting)

  const columns = useMemo(
    () => [
      columnHelper.display({
        id: 'chart',
        header: m.ratingCalculator_table_headers_chart({}, { locale }),
        cell: ({ row }) => <RatingChartCell row={row} />,
        meta: {
          cellProps: {
            padding: 'none',
          },
        },
      }),
      columnHelper.accessor((entry) => entry.includedIn ?? undefined, {
        id: 'includedIn',
        header: m.ratingCalculator_table_headers_includedIn({}, { locale }),
        cell: RatingCalculatorIncludedInCell,
        sortUndefined: 'last',
      }),
      columnHelper.accessor('comboFlag', {
        id: 'comboFlag',
        header: m.ratingCalculator_table_headers_combo({}, { locale }),
        cell: RatingCalculatorComboFlagCell,
        sortingFn: (a, b) => {
          const rankA = a.original.comboFlag ? COMBO_FLAG_CONFIG[a.original.comboFlag].rank : 0
          const rankB = b.original.comboFlag ? COMBO_FLAG_CONFIG[b.original.comboFlag].rank : 0
          return rankA - rankB
        },
      }),
      columnHelper.accessor('syncFlag', {
        id: 'syncFlag',
        header: m.ratingCalculator_table_headers_sync({}, { locale }),
        cell: RatingCalculatorSyncFlagCell,
        sortingFn: (a, b) => {
          const rankA = a.original.syncFlag ? SYNC_FLAG_CONFIG[a.original.syncFlag].rank : 0
          const rankB = b.original.syncFlag ? SYNC_FLAG_CONFIG[b.original.syncFlag].rank : 0
          return rankA - rankB
        },
      }),
      // Desktop only (hidden under 1024px in rating-table.css), like the combo and sync columns under 768px
      columnHelper.accessor((entry) => entry.sheet.internalLevelValue, {
        id: 'internalLevel',
        header: m.ratingCalculator_table_headers_internalLevel({}, { locale }),
        cell: RatingCalculatorInternalLevelCell,
      }),
      columnHelper.accessor((entry) => entry.dxScore, {
        id: 'dxScore',
        header: m.ratingCalculator_table_headers_dxScore({}, { locale }),
        cell: RatingCalculatorDxScoreCell,
        sortUndefined: 'last',
      }),
      columnHelper.accessor('achievementRate', {
        id: 'achievementRate',
        header: m.ratingCalculator_table_headers_achievementRate({}, { locale }),
        cell: RatingCalculatorAchievementRateCell,
      }),
      columnHelper.accessor('rating.ratingAwardValue', {
        id: 'rating',
        header: m.ratingCalculator_table_headers_rating({}, { locale }),
        cell: ({ row }) => (
          <div className="rating-value-cell">
            <span className="rating-value-stack">
              <RatingCalculatorRatingCell row={row} />
              <RatingCalculatorNextTarget row={row} />
            </span>
            <span className="rating-mobile-action">
              <RatingCalculatorRowActions entry={row.original} />
            </span>
          </div>
        ),
        sortingFn: (a, b) => {
          if (!a.original.rating) return -1
          if (!b.original.rating) return 1
          return a.original.rating.ratingAwardValue - b.original.rating.ratingAwardValue
        },
      }),
      columnHelper.display({
        id: 'actions',
        header: m.ratingCalculator_table_headers_actions({}, { locale }),
        cell: ({ row }) => <RatingCalculatorRowActions entry={row.original} />,
      }),
    ],
    [locale],
  )

  const data = useMemo(() => {
    return showOnlyB50 ? allEntries.filter((entry) => entry.includedIn) : allEntries
  }, [allEntries, showOnlyB50])

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    getRowId: (entry) => entry.sheetId,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  const TableComponents = useMemo(
    () =>
      ({
        Scroller: RatingCalculatorScroller,
        Table: RatingCalculatorTable,
        // oxlint-disable-next-line @typescript-eslint/no-explicit-any -- it is sort of impossible to type this
        TableHead: TableHead as any,
        TableRow: RatingCalculatorTableRow,
        TableBody: RatingCalculatorTableBody,
      }) as TableComponents<Row<Entry>>,
    [],
  )

  const getItemContent = useCallback((_: number, row: Row<Entry>) => <RatingCalculatorTableRowContent row={row} />, [])

  // False on the first render (as on the server), then follows the viewport; the CSS sets the row height to match
  const isDesktop = useMediaQuery(DESKTOP_QUERY)
  const rowHeight = ROW_HEIGHTS[isDesktop ? 'desktop' : 'base']

  // The header sits on the records panel like the form above it; only once it sticks over the rows does it take the
  // glass material and a shadow. A sentinel just above the table scrolls out of view at that moment.
  const sentinelRef = useRef<HTMLDivElement>(null)
  const [headerStuck, setHeaderStuck] = useState(false)
  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel || typeof IntersectionObserver === 'undefined') return
    // The root reaches far below the viewport, so the sentinel counts as intersecting anywhere from the top edge down.
    // Crossing the top edge is then the only transition, and a scroll jump past the whole viewport still reports it.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setHeaderStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0)
      },
      { rootMargin: '0px 0px 1000000px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [])

  return (
    <div className="rating-table-wrap" data-stuck={headerStuck || undefined}>
      <div ref={sentinelRef} className="rating-table-sentinel" aria-hidden="true" />
      <TableVirtuoso<Row<Entry>>
        // Virtuoso caches item measurements; a breakpoint change must discard the previous row heights.
        key={isDesktop ? 'desktop' : 'base'}
        useWindowScroll
        fixedItemHeight={rowHeight}
        computeItemKey={(_, row) => row.original.sheetId}
        data={table.getRowModel().rows}
        className="w-full"
        increaseViewportBy={400}
        overscan={10}
        components={TableComponents}
        fixedHeaderContent={() =>
          table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => {
                return (
                  <TableCell
                    key={header.id}
                    colSpan={header.colSpan}
                    className={`rating-col--${header.column.id}`}
                    scope="col"
                    sortDirection={header.column.getIsSorted() || false}
                  >
                    {header.isPlaceholder ? null : (
                      <RatingTableSortButton
                        label={flexRender(header.column.columnDef.header, header.getContext())}
                        canSort={header.column.getCanSort()}
                        sorted={header.column.getIsSorted()}
                        // The priority only means something when more than one column is sorted
                        priority={sorting.length > 1 ? header.column.getSortIndex() + 1 : null}
                        // The default order (bucket, then rating) reads as a plain bucket sort: one chevron, no
                        // numbers. A multi-sort the user builds shows its order as superscripts
                        showPriority={!defaultSorting}
                        quiet={defaultSorting && header.column.getSortIndex() > 0}
                        onClick={header.column.getToggleSortingHandler()}
                      />
                    )}
                  </TableCell>
                )
              })}
            </TableRow>
          ))
        }
        itemContent={getItemContent}
      />
    </div>
  )
}