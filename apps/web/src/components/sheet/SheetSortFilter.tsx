import { CategoryEnum, DifficultyEnum, VERSION_SORT_ORDER, VersionEnum } from '@gekichumai/dxdata'
import { DevTool } from '@hookform/devtools'
import {
  Button,
  ButtonBase,
  Collapse,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Grow,
} from '@mui/material'
import clsx from 'clsx'
import { MotionConfig, useReducedMotion } from 'motion/react'
import { type FC, type Ref, useCallback, useContext, useEffect, useId, useRef, useState, useTransition } from 'react'
import { FormProvider, useForm, useFormContext } from 'react-hook-form'
import { useEffectOnce, useLatest, useUpdateEffect } from 'react-use'
import MdiChevronDownIcon from '~icons/mdi/chevron-down'
import MdiFilterIcon from '~icons/mdi/filter'
import MdiInformationOutline from '~icons/mdi/information-outline'
import MdiRestore from '~icons/mdi/restore'
import { SheetDetailsContext } from '../../models/context/SheetDetailsContext'
import type { FlattenedSheet } from '../../songs'
import { SheetSortSelect } from './SheetSortSelect'
import { SheetCategoryFilter } from './filters/SheetCategoryFilter'
import { SheetFavoritesFilter } from './filters/SheetFavoritesFilter'
import { SheetDifficultyFilter, type SheetDifficultiesSource } from './filters/SheetDifficultyFilter'
import { SheetInternalLevelFilter } from './filters/SheetInternalLevelFilter'
import { SheetTagFilter } from './filters/SheetTagFilter'
import { SheetVersionFilter } from './filters/SheetVersionFilter'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { browserStorage } from '@/utils/persisted'
import type { SheetFilterPreset } from './sheetFilterLink'
import {
  chooseSheetDifficulties,
  clearChosenSheetDifficulties,
  DEFAULT_SHEET_DIFFICULTIES,
  type AutoSheetFilters,
  DEFAULT_AUTO_SHEET_FILTERS,
  EVERY_LEVEL,
  inGameOrder,
  readChosenSheetDifficulties,
  sameDifficulties,
  sameLevelRange,
  SHEET_DIFFICULTIES,
  useChosenSheetDifficulties,
} from './sheetDifficultyPreference'

export interface SortPredicate {
  descriptor: keyof FlattenedSheet
  direction: 'asc' | 'desc'
}

export interface SheetSortFilterForm {
  filters: {
    versions: VersionEnum[]
    internalLevelValue?: {
      min: number
      max: number
    }
    /** The level range is the one "Auto" chose from the player's Best 50, not one the visitor or a link set */
    levelFromAuto?: boolean
    tags: number[]
    categories: CategoryEnum[]
    difficulties: DifficultyEnum[]
    favoritesOnly: boolean
  }
  sorts: SortPredicate[]
}

export const getDefaultSheetSortFilterForm = (): SheetSortFilterForm => ({
  filters: {
    versions: Object.values(VersionEnum),
    internalLevelValue: {
      min: 1.0,
      max: 15.0,
    },
    tags: [],
    categories: Object.values(CategoryEnum),
    // What "Auto" shows a visitor without scores: the list's own difficulties are laid over it (SheetSortFilter)
    difficulties: [...DEFAULT_SHEET_DIFFICULTIES],
    favoritesOnly: false,
  },
  sorts: [
    {
      descriptor: 'releaseDate',
      direction: 'desc',
    },
  ],
})

/** The form with its genre filter narrowed to one genre (a `/?genre=` link); without one, the form as it is */
export const withGenreFilter = (form: SheetSortFilterForm, genre: CategoryEnum | undefined): SheetSortFilterForm =>
  genre ? { ...form, filters: { ...form.filters, categories: [genre] } } : form

const CURRENT_SCHEMA_VERSION = 1
const SHEET_SORT_FILTER_STORAGE_KEY = 'dxrating-sheet-sort-filter'
/** The newest game version this build knows: saved filters from a build that knew an older one are dropped, since
 * their version list would leave the new version's charts out */
const latestKnownVersion = () => VERSION_SORT_ORDER[VERSION_SORT_ORDER.length - 1]

/**
 * The sort and filters last until the tab is closed (sessionStorage): they survive opening a chart and coming back,
 * or a reload, and a new visit starts from the defaults. They used to expire 5 minutes after the last change, which
 * reset them without a word; the trigger now shows how many are active, so a kept filter is never a surprise.
 */
const sortFilterStorage = () => browserStorage('session')

const clearPersistedSheetSortFilter = () => {
  if (typeof window === 'undefined') return
  try {
    sortFilterStorage()?.removeItem(SHEET_SORT_FILTER_STORAGE_KEY)
    // The 5-minute copy older builds kept in localStorage
    browserStorage('local')?.removeItem(SHEET_SORT_FILTER_STORAGE_KEY)
  } catch {
    // Storage blocked: nothing persisted to clear
  }
}

const sameMembers = <T,>(a: readonly T[] | undefined, b: readonly T[]) =>
  (a ?? []).length === b.length && b.every((value) => (a ?? []).includes(value))

/**
 * How many filter groups (and the sort, as one) differ from the defaults: the number on the trigger. The difficulties
 * and the level range count when they differ from what "Auto" shows this visitor.
 */
export const countActiveSortFilters = (
  form: SheetSortFilterForm | undefined,
  auto: AutoSheetFilters = DEFAULT_AUTO_SHEET_FILTERS,
): number => {
  if (!form) return 0
  const defaults = getDefaultSheetSortFilterForm()
  const { filters } = form
  const everyLevel = sameLevelRange(filters.internalLevelValue ?? EVERY_LEVEL, EVERY_LEVEL)
  // Difficulties picked by hand drop the level range Auto would apply (SheetSortFilter): picked back to the very set
  // Auto shows, the list still differs from Auto's, and the difficulties are what made it so
  const autoRangeDropped = !!auto.internalLevelValue && !filters.levelFromAuto && everyLevel
  return [
    !sameMembers(filters.versions, defaults.filters.versions),
    !filters.levelFromAuto && !everyLevel,
    (filters.tags ?? []).length > 0,
    !sameMembers(filters.categories, defaults.filters.categories),
    !sameMembers(filters.difficulties, auto.difficulties) || autoRangeDropped,
    !!filters.favoritesOnly,
    JSON.stringify(form.sorts ?? []) !== JSON.stringify(defaults.sorts),
  ].filter(Boolean).length
}

type SchemaFilterFormVersionZero = SheetSortFilterForm
const isSchemaFilterFormVersionZero = (v: unknown): v is SchemaFilterFormVersionZero => {
  if (typeof v !== 'object' || v === null) {
    return false
  }

  if (typeof (v as SchemaFilterFormVersionZero).filters !== 'object') {
    return false
  }

  if (typeof (v as SchemaFilterFormVersionZero).sorts !== 'object') {
    return false
  }

  return true
}
type SchemaFilterFormVersionOne = { version: 1; payload: SheetSortFilterForm }
const isSchemaFilterFormVersionOne = (v: unknown): v is SchemaFilterFormVersionOne => {
  if (typeof v !== 'object' || v === null) {
    return false
  }

  if ((v as SchemaFilterFormVersionOne).version !== 1) {
    return false
  }

  if (typeof (v as SchemaFilterFormVersionOne).payload !== 'object') {
    return false
  }

  return true
}

// oxlint-disable-next-line @typescript-eslint/no-explicit-any
const migrations = {
  1: (v: SchemaFilterFormVersionZero): SheetSortFilterForm => {
    return {
      ...v,
      filters: {
        ...v.filters,
        versions: Object.values(VersionEnum),
      },
    }
  },
}

export const validateAndMigrate = (alreadySaved: unknown): SheetSortFilterForm => {
  if (typeof alreadySaved !== 'object') {
    throw new Error('Invalid saved sort filter')
  }
  const { version, payload } = (() => {
    if (isSchemaFilterFormVersionZero(alreadySaved)) {
      return {
        version: 0,
        payload: alreadySaved,
      }
    }

    if (isSchemaFilterFormVersionOne(alreadySaved)) {
      return alreadySaved
    }

    throw new Error('Invalid saved sort filter')
  })()

  if (payload.filters.tags === undefined) {
    payload.filters.tags = []
  }

  if (payload.filters.categories === undefined) {
    payload.filters.categories = Object.values(CategoryEnum)
  }

  if (payload.filters.favoritesOnly === undefined) {
    payload.filters.favoritesOnly = false
  }

  if (payload.filters.difficulties === undefined) {
    payload.filters.difficulties = [...DEFAULT_SHEET_DIFFICULTIES]
  }

  // Auto's level range is never saved (toPersisted), so a saved range is the visitor's own
  payload.filters.levelFromAuto = false

  // apply migrations
  let migrated = payload
  for (let i = version + 1; i <= CURRENT_SCHEMA_VERSION; i++) {
    if (migrations[i as keyof typeof migrations]) {
      migrated = migrations[i as keyof typeof migrations](migrated)
    }
  }

  return migrated
}

const loadSavedSheetSortFilterForm = (): SheetSortFilterForm | null => {
  if (typeof window === 'undefined') {
    return null
  }

  let alreadySaved: string | null = null
  try {
    alreadySaved = sortFilterStorage()?.getItem(SHEET_SORT_FILTER_STORAGE_KEY) ?? null
    // A copy an older build left in localStorage is not carried over: it would come back on every visit
    browserStorage('local')?.removeItem(SHEET_SORT_FILTER_STORAGE_KEY)
  } catch {
    return null
  }
  if (!alreadySaved) {
    return null
  }

  try {
    const parsed = JSON.parse(alreadySaved)
    // Checked per tab, next to the payload: a shared marker would let one tab's update skip another tab's reset
    if (parsed?.latestVersion !== latestKnownVersion()) {
      clearPersistedSheetSortFilter()
      return null
    }
    return validateAndMigrate(parsed)
  } catch (e) {
    console.warn('Failed to parse saved sort filter', e)
    clearPersistedSheetSortFilter()
    return null
  }
}

export const SheetSortFilter: FC<{
  onChange?: (form: SheetSortFilterForm) => void
  /**
   * A genre from the URL (`/?genre=`): the genre filter narrows to it, over the saved filters (or a link's `preset`),
   * whenever it changes
   */
  genre?: CategoryEnum
  expanded?: boolean
  contentId?: string
  onExpandedChange?: (expanded: boolean) => void
  showDefaultTrigger?: boolean
  /**
   * Filters a link set (sheetFilterLink.ts): applied once on mount over the defaults, in place of the saved ones. A
   * `genre` is laid over them as it is over the saved filters, and clearing it comes back to them
   */
  preset?: SheetFilterPreset | null
  /**
   * What "Auto" shows this visitor (useAutoSheetFilters): the list's difficulties and level range until the visitor
   * picks their own. Without it, the default for a visitor without scores
   */
  autoFilters?: AutoSheetFilters
}> = ({
  onChange,
  genre,
  expanded,
  contentId,
  onExpandedChange,
  showDefaultTrigger,
  preset,
  autoFilters = DEFAULT_AUTO_SHEET_FILTERS,
}) => {
  const methods = useForm<SheetSortFilterForm>({
    mode: 'onChange',
    defaultValues: withGenreFilter(getDefaultSheetSortFilterForm(), genre),
  })

  // The difficulties are the one filter that outlives the tab: the visitor's own choice, kept in this browser
  // (sheetDifficultyPreference.ts). Until they make one the list follows "Auto", which sets the difficulties and,
  // for a player with scores, the level range. A link's preset is neither: its list shows what the link names (every
  // difficulty when it names none, as its author saw it) until the visitor changes a difficulty by hand
  const chosenDifficulties = useChosenSheetDifficulties()
  const [linked, setLinkedState] = useState(false)
  // As it is now, for the handlers and effects that run before the next render
  const linkedNow = useRef(false)
  const setLinked = useCallback((next: boolean) => {
    linkedNow.current = next
    setLinkedState(next)
  }, [])
  const latest = useLatest({ chosenDifficulties, autoFilters })
  const setDifficulties = useCallback(
    (difficulties: readonly DifficultyEnum[]) => {
      if (sameDifficulties(methods.getValues('filters.difficulties'), difficulties)) return
      methods.setValue('filters.difficulties', [...difficulties], { shouldDirty: true })
    },
    [methods],
  )
  // The level range has no stored choice. Until a level is entered by hand in this tab, or a link or the tab's saved
  // filters bring one, it is Auto's: the range around the Best 50 while Auto also chooses the difficulties, and every
  // level otherwise (a difficulty picked by hand is shown whole: Auto's range would hide a Basic chart from a player
  // at 14). The form carries `filters.levelFromAuto` while the range is Auto's, so the list, the saved filters and the
  // caption read where it came from and never guess it from the numbers
  const levelByHand = useRef(false)
  const applyAutoLevel = useCallback(() => {
    if (levelByHand.current) return
    // The stored choice and the link as they are now, not as the last render saw them: this also runs right after
    // they change. A link's difficulties are no more Auto's than a stored choice
    const autoDifficulties = readChosenSheetDifficulties() === null && !linkedNow.current
    const range = autoDifficulties ? latest.current.autoFilters.internalLevelValue : undefined
    if (!!methods.getValues('filters.levelFromAuto') !== !!range) {
      methods.setValue('filters.levelFromAuto', !!range, { shouldDirty: true })
    }
    if (!sameLevelRange(methods.getValues('filters.internalLevelValue'), range ?? EVERY_LEVEL)) {
      methods.setValue('filters.internalLevelValue', { ...(range ?? EVERY_LEVEL) }, { shouldDirty: true })
    }
  }, [latest, methods])
  // The visitor's choice or their scores changed (here or in another tab) after the mount effect below read them
  const ownFiltersKey = `${chosenDifficulties?.join(',') ?? 'auto'}|${JSON.stringify(autoFilters)}`
  useUpdateEffect(() => {
    const { chosenDifficulties, autoFilters } = latest.current
    if (!linkedNow.current) setDifficulties(chosenDifficulties ?? autoFilters.difficulties)
    applyAutoLevel()
  }, [ownFiltersKey, latest, setDifficulties, applyAutoLevel])
  const chooseDifficulties = useCallback(
    (picked: DifficultyEnum[]) => {
      const difficulties = inGameOrder(picked)
      setLinked(false)
      chooseSheetDifficulties(difficulties)
      setDifficulties(difficulties)
      applyAutoLevel()
    },
    [setLinked, setDifficulties, applyAutoLevel],
  )
  const followAutoLevel = useCallback(() => {
    levelByHand.current = false
    applyAutoLevel()
  }, [applyAutoLevel])
  /** The difficulty section's reset: Auto chooses the difficulties again; a level entered by hand stays */
  const followAutoDifficulties = useCallback(() => {
    setLinked(false)
    clearChosenSheetDifficulties()
    setDifficulties(latest.current.autoFilters.difficulties)
    applyAutoLevel()
  }, [latest, setLinked, setDifficulties, applyAutoLevel])
  /** The Auto chip and "Reset all": the difficulties and the level range both go back to Auto */
  const followAuto = useCallback(() => {
    levelByHand.current = false
    followAutoDifficulties()
  }, [followAutoDifficulties])
  const levelEnteredByHand = useCallback(() => {
    levelByHand.current = true
    if (methods.getValues('filters.levelFromAuto')) {
      methods.setValue('filters.levelFromAuto', false, { shouldDirty: true })
    }
  }, [methods])

  // The URL's genre is laid over the categories the user chose, and is never saved as their choice: while the
  // categories are still that one genre, the saved form keeps the categories from underneath, so leaving the genre
  // page (or a fresh mount without `genre`) brings the user's own genre filter back
  const genreOverlay = useRef<{ genre: CategoryEnum; underneath: CategoryEnum[] } | null>(
    genre ? { genre, underneath: getDefaultSheetSortFilterForm().filters.categories } : null,
  )
  const toPersisted = useCallback((shown: SheetSortFilterForm): SheetSortFilterForm => {
    // The level range Auto chose is not the tab's own filter: saved, it would outlive the scores it came from.
    // The next mount gets it from Auto again
    const form = shown.filters?.levelFromAuto
      ? { ...shown, filters: { ...shown.filters, internalLevelValue: { ...EVERY_LEVEL }, levelFromAuto: false } }
      : shown
    const overlay = genreOverlay.current
    if (!overlay) return form
    const categories = form.filters?.categories ?? []
    if (categories.length === 1 && categories[0] === overlay.genre) {
      return { ...form, filters: { ...form.filters, categories: overlay.underneath } }
    }
    // The categories were changed by hand: from here on they are the user's own
    genreOverlay.current = null
    return form
  }, [])

  useEffectOnce(() => {
    // The base the URL genre (if any) lies over: the filters a link set, over the defaults and in place of the saved
    // ones (the link's list never depends on what the visitor filtered before), else the filters this tab saved
    const defaults = getDefaultSheetSortFilterForm()
    const saved = preset ? null : loadSavedSheetSortFilterForm()
    const base = preset ? { ...defaults, filters: { ...defaults.filters, ...preset } } : saved
    // Read here, not at render: during hydration the render still has the server's "nothing chosen"
    const chosen = preset ? null : readChosenSheetDifficulties()
    const difficulties = preset
      ? (preset.difficulties ?? [...SHEET_DIFFICULTIES])
      : (chosen ?? [...autoFilters.difficulties])
    // A link's level range (every level when it names none) and one the tab saved are the visitor's to keep;
    // otherwise the range is Auto's, when the scores are already known at mount (they usually arrive after it)
    levelByHand.current =
      !!base && !(saved && sameLevelRange(saved.filters.internalLevelValue ?? EVERY_LEVEL, EVERY_LEVEL))
    const level = levelByHand.current || chosen ? undefined : autoFilters.internalLevelValue
    if (preset) setLinked(true)

    if (base || level || !sameDifficulties(difficulties, defaults.filters.difficulties)) {
      const form = base ?? defaults
      if (base && genreOverlay.current) {
        genreOverlay.current = { ...genreOverlay.current, underneath: base.filters.categories }
      }
      const values = withGenreFilter(
        {
          ...form,
          filters: {
            ...form.filters,
            difficulties,
            ...(level && { internalLevelValue: { ...level }, levelFromAuto: true }),
          },
        },
        genre,
      )
      methods.reset(values)
      onChange?.(values)
      return
    }

    onChange?.(methods.getValues())
  })

  // A genre link followed while the list is open (from the chart dialog), or the genre taken off the URL
  const appliedGenre = useRef(genre)
  useEffect(() => {
    const previous = appliedGenre.current
    appliedGenre.current = genre
    if (genre === previous) return
    const overlay = genreOverlay.current
    // Still showing the previous URL genre: what lies underneath is what the user chose before it
    const underneath = overlay ? overlay.underneath : methods.getValues('filters.categories')
    if (genre) {
      genreOverlay.current = { genre, underneath }
      methods.setValue('filters.categories', [genre], { shouldDirty: true })
      return
    }
    // The URL's genre went away: its filter goes with it, unless the categories were changed by hand since
    genreOverlay.current = null
    if (overlay) {
      methods.setValue('filters.categories', underneath, { shouldDirty: true })
    }
  }, [genre, methods])

  return (
    <FormProvider {...methods}>
      <SheetSortFilterFormListener onChange={onChange} toPersisted={toPersisted} />
      <SheetSortFilterFormContent
        expanded={expanded}
        contentId={contentId}
        onExpandedChange={onExpandedChange}
        showDefaultTrigger={showDefaultTrigger}
        autoFilters={autoFilters}
        difficultiesFrom={linked ? 'link' : chosenDifficulties === null ? 'auto' : 'choice'}
        onChooseDifficulties={chooseDifficulties}
        onAuto={followAuto}
        onAutoDifficulties={followAutoDifficulties}
        onLevelEdited={levelEnteredByHand}
        onAutoLevel={followAutoLevel}
      />
    </FormProvider>
  )
}

const SheetSortFilterFormListener: FC<{
  onChange?: (form: SheetSortFilterForm) => void
  /**
   * What of the form is saved for the tab: the form without a genre that only the URL applied. It runs on every change,
   * saved or not, since it also ends the URL genre's overlay once the genres are changed by hand
   */
  toPersisted: (form: SheetSortFilterForm) => SheetSortFilterForm
}> = ({ onChange, toPersisted }) => {
  const { watch } = useFormContext<SheetSortFilterForm>()

  useEffect(() => {
    const subscription = watch((data) => {
      if (data.filters || data.sorts) {
        const form = data as SheetSortFilterForm
        // Before and apart from the storage write: this is also what notices a genre changed by hand and drops the
        // URL genre's overlay, which must happen even when sessionStorage is blocked and nothing is saved
        const payload = toPersisted(form)
        onChange?.(form)
        try {
          sortFilterStorage()?.setItem(
            SHEET_SORT_FILTER_STORAGE_KEY,
            JSON.stringify({ version: CURRENT_SCHEMA_VERSION, payload, latestVersion: latestKnownVersion() }),
          )
        } catch {
          // Storage full or blocked: the choice still applies to this page
        }
      }
    })

    return () => subscription.unsubscribe()
  }, [onChange, toPersisted, watch])

  return null
}

const SheetSortFilterFormReset: FC<{
  onReset: () => void
}> = ({ onReset }) => {
  const locale = useLocale()
  const [openDialog, setOpenDialog] = useState(false)

  return (
    <>
      <Dialog open={openDialog} onClose={() => setOpenDialog(false)} TransitionComponent={Grow}>
        <DialogTitle>{m.sheet_sortAndFilter_reset_dialog_title({}, { locale })}</DialogTitle>
        <DialogContent>
          <DialogContentText>{m.sheet_sortAndFilter_reset_dialog_message({}, { locale })}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setOpenDialog(false)
            }}
          >
            {m.sheet_sortAndFilter_reset_dialog_cancel({}, { locale })}
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={() => {
              setOpenDialog(false)
              onReset()
            }}
          >
            {m.sheet_sortAndFilter_reset_dialog_confirm({}, { locale })}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Resetting is undoable by hand and confirmed first, so only the dialog's confirm button is red */}
      <Button
        variant="outlined"
        color="inherit"
        className="!border-black/25"
        startIcon={<MdiRestore aria-hidden="true" />}
        onClick={() => setOpenDialog(true)}
        size="small"
      >
        {m.sheet_sortAndFilter_reset_button({}, { locale })}
      </Button>
    </>
  )
}

export const SheetSortFilterTrigger: FC<{
  expanded: boolean
  contentId: string
  onToggle: () => void
  pending?: boolean
  /** Filter groups (and the sort) changed from the defaults: shown as a count, so a kept filter is visible */
  activeCount?: number
  variant?: 'bar' | 'compact'
  className?: string
  /** Lets the page move focus here when a control it removes (the genre chip) had it */
  buttonRef?: Ref<HTMLButtonElement>
}> = ({ expanded, contentId, onToggle, pending = false, activeCount = 0, variant = 'bar', className, buttonRef }) => {
  const locale = useLocale()
  const activeLabel = activeCount > 0 ? m.sheet_sortAndFilter_active({ n: activeCount }, { locale }) : null
  const activeBadge = activeLabel && (
    <span
      aria-hidden
      className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent-strong px-1 text-[11px] leading-none font-bold text-[var(--on-accent)] num"
      title={activeLabel}
    >
      {activeCount}
    </span>
  )

  if (variant === 'compact') {
    return (
      <Button
        ref={buttonRef}
        variant="outlined"
        color="inherit"
        className={clsx(
          'relative !min-h-[56px] !min-w-[6.25rem] shrink-0 !px-3 !py-1.5 transition-[background-color,border-color] duration-150',
          '!flex !items-center !justify-center gap-1.5 !text-fg-1 backdrop-blur-[12px] backdrop-saturate-150',
          // Same material and edge as the search field beside it; open, it takes the accent tint and edge
          expanded
            ? '!border-accent-strong !bg-accent-subtle'
            : activeCount > 0
              ? '!border-accent-strong !bg-[var(--glass-thin-bg)]'
              : '!border-black/25 !bg-[var(--glass-thin-bg)] hover:!border-black/60',
          className,
        )}
        aria-label={[m.sheet_sortAndFilter_title({}, { locale }), activeLabel].filter(Boolean).join(', ')}
        aria-controls={contentId}
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <MdiFilterIcon aria-hidden="true" className="h-5 w-5 shrink-0" />
        <span className="flex flex-col text-left text-xs font-semibold leading-tight">
          <span className="whitespace-nowrap">{m.sheet_filter_title({}, { locale })}</span>
          <span className="whitespace-nowrap">{m.sheet_sort_title({}, { locale })}</span>
        </span>
        <MdiChevronDownIcon
          aria-hidden="true"
          className={clsx(
            'h-4 w-4 shrink-0 motion-safe:transition-transform duration-300',
            expanded && 'transform rotate-180',
          )}
        />
        {activeBadge && <span className="absolute -right-1.5 -top-1.5">{activeBadge}</span>}
        {pending && <CircularProgress disableShrink className="absolute right-1 top-1 !h-3 !w-3" />}
      </Button>
    )
  }

  return (
    <ButtonBase
      ref={buttonRef}
      className={clsx(
        'px-4 w-full flex items-center transition-[background-color,padding] duration-300 motion-reduce:transition-[background-color]',
        expanded ? 'bg-accent-subtle py-4' : 'hover:bg-black/4 py-3',
        className,
      )}
      aria-controls={contentId}
      aria-expanded={expanded}
      onClick={onToggle}
    >
      <div className="text-xl font-semibold leading-none">{m.sheet_sortAndFilter_title({}, { locale })}</div>
      {activeBadge && <span className="ml-2">{activeBadge}</span>}
      {activeLabel && <span className="sr-only">{activeLabel}</span>}
      {pending && <CircularProgress disableShrink className="ml-2 !h-4 !w-4" />}
      <div className="flex-1" />
      <MdiChevronDownIcon
        aria-hidden="true"
        className={clsx('w-6 h-6 motion-safe:transition-transform', expanded && 'transform rotate-180')}
      />
    </ButtonBase>
  )
}

const SheetSortFilterFormContent: FC<{
  expanded?: boolean
  contentId?: string
  onExpandedChange?: (expanded: boolean) => void
  showDefaultTrigger?: boolean
  autoFilters: AutoSheetFilters
  difficultiesFrom: SheetDifficultiesSource
  onChooseDifficulties: (difficulties: DifficultyEnum[]) => void
  onAuto: () => void
  onAutoDifficulties: () => void
  /** The visitor changed the level range by hand */
  onLevelEdited: () => void
  /** The level section's reset: back to the range Auto shows */
  onAutoLevel: () => void
}> = ({
  expanded: controlledExpanded,
  contentId,
  onExpandedChange,
  showDefaultTrigger = true,
  autoFilters,
  difficultiesFrom,
  onChooseDifficulties,
  onAuto,
  onAutoDifficulties,
  onLevelEdited,
  onAutoLevel,
}) => {
  const locale = useLocale()
  const { queryActive } = useContext(SheetDetailsContext)
  const { control, setValue, reset } = useFormContext<SheetSortFilterForm>()
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(false)
  const [pending, startTransition] = useTransition()
  const generatedContentId = useId()
  const resolvedContentId = contentId ?? generatedContentId
  const expanded = controlledExpanded ?? uncontrolledExpanded
  const [contentMotionVisible, setContentMotionVisible] = useState(expanded)
  // the height animates only where motion is welcome, and closes faster than it opens
  const collapseTimeout = useReducedMotion() ? 0 : { enter: 275, exit: 150 }

  useEffect(() => {
    if (!expanded) {
      setContentMotionVisible(false)
      return
    }

    const animationFrame = window.requestAnimationFrame(() => setContentMotionVisible(true))
    return () => window.cancelAnimationFrame(animationFrame)
  }, [expanded])

  const toggleExpanded = () => {
    startTransition(() => {
      if (controlledExpanded === undefined) {
        setUncontrolledExpanded((currentExpanded) => {
          const nextExpanded = !currentExpanded
          onExpandedChange?.(nextExpanded)
          return nextExpanded
        })
        return
      }

      onExpandedChange?.(!controlledExpanded)
    })
  }

  const resetByFilter = (...filters: (keyof SheetSortFilterForm['filters'])[]) => {
    const defaultForm = getDefaultSheetSortFilterForm()
    for (const filter of filters) {
      setValue(`filters.${filter}`, defaultForm.filters[filter])
    }
  }

  const contentMotionClassName = clsx(
    'origin-top transition-[opacity,transform,filter] ease-[cubic-bezier(0.2,0,0,1)]',
    // the panel moves only where motion is welcome; otherwise it only fades. Closing is shorter than opening
    contentMotionVisible
      ? 'opacity-100 translate-y-0 scale-100 blur-0 duration-[275ms]'
      : 'opacity-0 motion-safe:-translate-y-1 motion-safe:scale-[0.995] motion-safe:blur-[1px] duration-150',
  )

  const collapsibleInner = (
    <div className="p-4 w-full flex flex-col gap-6">
      <section className="flex flex-col gap-4" aria-labelledby={`${resolvedContentId}-filter`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={`${resolvedContentId}-filter`} className="m-0 text-xl font-semibold leading-tight">
            {m.sheet_filter_title({}, { locale })}
          </h2>
          <SheetSortFilterFormReset
            onReset={() => {
              const defaults = getDefaultSheetSortFilterForm()
              // Back to "Auto", which for a visitor with scores is not the bare default
              onAuto()
              reset({
                ...defaults,
                filters: {
                  ...defaults.filters,
                  difficulties: [...autoFilters.difficulties],
                  internalLevelValue: { ...(autoFilters.internalLevelValue ?? EVERY_LEVEL) },
                  levelFromAuto: !!autoFilters.internalLevelValue,
                },
              })
              clearPersistedSheetSortFilter()
            }}
          />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
          <SheetTagFilter control={control} reset={() => resetByFilter('tags')} />
          <SheetInternalLevelFilter control={control} onEdit={onLevelEdited} reset={onAutoLevel} />
          <SheetCategoryFilter control={control} reset={() => resetByFilter('categories')} />
          <SheetDifficultyFilter
            control={control}
            from={difficultiesFrom}
            onChoose={onChooseDifficulties}
            onAuto={onAuto}
            onReset={onAutoDifficulties}
          />
          <SheetVersionFilter control={control} reset={() => resetByFilter('versions')} />
          <SheetFavoritesFilter control={control} reset={() => resetByFilter('favoritesOnly')} />
        </div>
      </section>

      <div className="h-px w-full bg-[var(--glass-border)]" />

      <section className="flex flex-col gap-4" aria-labelledby={`${resolvedContentId}-sort`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id={`${resolvedContentId}-sort`} className="m-0 text-xl font-semibold leading-tight">
            {m.sheet_sort_title({}, { locale })}
          </h2>
          {queryActive && (
            <p className="m-0 inline-flex items-center gap-1 text-sm text-fg-2">
              <MdiInformationOutline aria-hidden="true" className="shrink-0" />
              {m.sheet_sort_temporarilyDisabled({}, { locale })}
            </p>
          )}
        </div>
        {/* A search orders results by relevance and ignores the sort, so the controls are inert until it is cleared */}
        <div inert={queryActive} className={clsx(queryActive && 'opacity-50')}>
          <SheetSortSelect control={control} />
        </div>
      </section>
    </div>
  )

  return (
    // Under reduced motion the sort and slider springs become instant
    <MotionConfig reducedMotion="user">
      {import.meta.env.DEV && <DevTool control={control} />}
      {showDefaultTrigger ? (
        // The page panel material, not the overlay Paper: this sits in the page flow
        <div className="glass w-full flex flex-col overflow-hidden">
          <SheetSortFilterTrigger
            expanded={expanded}
            contentId={resolvedContentId}
            onToggle={toggleExpanded}
            pending={pending}
          />

          <Collapse className="w-full" in={expanded} timeout={collapseTimeout} unmountOnExit>
            <div id={resolvedContentId} className={contentMotionClassName}>
              {collapsibleInner}
            </div>
          </Collapse>
        </div>
      ) : (
        <Collapse className="w-full" in={expanded} timeout={collapseTimeout} unmountOnExit>
          <div className="glass w-full flex flex-col overflow-hidden">
            <div id={resolvedContentId} className={contentMotionClassName}>
              {collapsibleInner}
            </div>
          </div>
        </Collapse>
      )}
    </MotionConfig>
  )
}