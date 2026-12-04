import type { VersionEnum } from '@gekichumai/dxdata'
import clsx from 'clsx'
import {
  type ButtonHTMLAttributes,
  type FC,
  forwardRef,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import MdiArrowUp from '~icons/mdi/arrow-up'
import MdiCheck from '~icons/mdi/check'
import MdiChevronDown from '~icons/mdi/chevron-down'
import { ResponsiveDialog } from '../global/ResponsiveDialog'
import { VersionLogo } from './VersionLogo'
import { ERA_LABELS, ERA_RANGES } from './VersionPairList'
import {
  NEWEST_VERSION,
  VERSION_ERAS,
  isPlusVersion,
  pairVersions,
  versionEraOf,
  versionsNewestFirst,
} from './versionEras'
import { useCatalogDocument } from '@/catalog/CatalogContext'
import { useLocale } from '@/i18n/LocaleProvider'
import { formatCalendarMonth } from '@/utils/dateFormatting'
import { m } from '@/paraglide/messages'

/** One choice in the picker. `key` tells apart two choices with the same version (one per region, say) */
export interface VersionPickerOption {
  key: string
  version: VersionEnum
  selected: boolean
  /** A second line under the logo, such as the region */
  description?: ReactNode
}

const TILE_SELECTOR = '[data-version-tile]'

/**
 * Moves focus through every choice of the picker in order, from the regional releases into the timeline: down and
 * right go to the next (one step older on the timeline), up and left to the previous, Home and End to the ends
 */
function moveTileFocus(event: KeyboardEvent<HTMLElement>) {
  const key = event.key
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return
  const current = (event.target as HTMLElement).closest<HTMLElement>(TILE_SELECTOR)
  if (!current) return
  const root = event.currentTarget.closest<HTMLElement>('[data-version-picker]') ?? event.currentTarget
  const tiles = [...root.querySelectorAll<HTMLElement>(TILE_SELECTOR)]
  const index = tiles.indexOf(current)
  if (index < 0) return
  event.preventDefault()
  const rtl = getComputedStyle(current).direction === 'rtl'
  const forward = key === 'ArrowDown' || (key === 'ArrowRight') !== rtl
  const next =
    key === 'Home'
      ? tiles[0]
      : key === 'End'
        ? tiles.at(-1)
        : key.startsWith('Arrow')
          ? tiles[index + (forward ? 1 : -1)]
          : undefined
  next?.focus()
}

const SELECTED_SURFACE =
  'glass-thin !bg-[color-mix(in_oklab,var(--accent)_16%,transparent)] shadow-[inset_0_0_0_2px_var(--accent)]'

/**
 * A regional release tile: its logo (or its name set as a plate, for the classic cabinets), an optional second line,
 * and a check badge with an accent ring when selected, so the selection never rests on colour alone.
 */
const VersionPickerTile: FC<{
  option: VersionPickerOption
  tabStop: boolean
  onPick: (option: VersionPickerOption) => void
}> = ({ option, tabStop, onPick }) => (
  <button
    type="button"
    // A button for the click, Enter and Space it brings; an option of the list for its selected state
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
    role="option"
    aria-selected={option.selected}
    data-version-tile=""
    data-selected={option.selected || undefined}
    tabIndex={tabStop ? 0 : -1}
    title={option.version}
    onClick={() => onPick(option)}
    className={clsx(
      'relative flex w-full min-w-0 flex-col items-stretch gap-1 rounded-[var(--radius-md)] border-0 px-2 py-1.5 font-inherit text-start cursor-pointer',
      'transition-[background-color,box-shadow] duration-[var(--duration-fast)] ease-[var(--ease-out)]',
      option.selected ? SELECTED_SURFACE : 'glass-inset text-fg-1 hover:bg-surface/70',
    )}
  >
    <VersionLogo version={option.version} decorative={false} className="h-10 max-w-full self-center text-xs" />
    {option.description && (
      <span className={clsx('truncate text-center text-xs', option.selected ? 'text-fg-1 font-semibold' : 'text-fg-2')}>
        {option.description}
      </span>
    )}
    <span
      aria-hidden
      className={clsx(
        'absolute -top-1.5 -end-1.5 grid size-5 place-items-center rounded-full bg-accent-strong text-on-accent shadow-sm transition-[opacity,scale] duration-[var(--duration-fast)] ease-[var(--ease-out)]',
        option.selected ? 'opacity-100 scale-100' : 'opacity-0 scale-75',
      )}
    >
      <MdiCheck className="size-3.5" />
    </span>
  </button>
)

/** The tab stop of a group of choices: its first selected one, else its first */
const tabStopKey = (options: readonly VersionPickerOption[]) => (options.find((o) => o.selected) ?? options[0])?.key

/** The regional releases: a row of tiles, not part of the timeline (each is a region's newest version) */
const VersionTileList: FC<{
  label: string
  multiple: boolean
  options: VersionPickerOption[]
  onPick: (option: VersionPickerOption) => void
}> = ({ label, multiple, options, onPick }) => {
  const stop = tabStopKey(options)
  return (
    // A listbox of buttons: <select> cannot hold logos
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
    <div role="listbox" aria-label={label} aria-multiselectable={multiple || undefined} onKeyDown={moveTileFocus}>
      <ul role="none" className="m-0 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-3">
        {options.map((option) => (
          <li key={option.key} role="none" className="min-w-0">
            <VersionPickerTile option={option} tabStop={option.key === stop} onPick={onPick} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * One version on the timeline: a dot on the rail (a full dot for a new version, a small one for its PLUS), the logo,
 * the name and when it came out in Japan, a "Newest" tag on the game's newest version, and a check when chosen. The
 * selection is an accent ring and a check, never colour alone.
 */
const VersionTimelineRow: FC<{
  option: VersionPickerOption
  multiple: boolean
  tabStop: boolean
  releaseDate: string | undefined
  first: boolean
  last: boolean
  onPick: (option: VersionPickerOption) => void
}> = ({ option, multiple, tabStop, releaseDate, first, last, onPick }) => {
  const locale = useLocale()
  const { version, selected } = option
  const plus = isPlusVersion(version)
  const newest = version === NEWEST_VERSION
  const date = releaseDate ? formatCalendarMonth(releaseDate, locale) : null
  const id = useId()

  return (
    <button
      type="button"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="option"
      aria-selected={selected}
      aria-labelledby={`${id}-name`}
      aria-describedby={[newest && `${id}-newest`, date && `${id}-date`].filter(Boolean).join(' ') || undefined}
      data-version-tile=""
      data-selected={selected || undefined}
      tabIndex={tabStop ? 0 : -1}
      onClick={() => onPick(option)}
      className={clsx(
        'group relative grid w-full min-h-12 grid-cols-[1.5rem_4.5rem_minmax(0,1fr)_auto] items-center gap-x-3 rounded-[var(--radius-md)] border-0 py-1 pe-3 ps-1 font-inherit text-start text-fg-1 cursor-pointer',
        'transition-[background-color,box-shadow] duration-[var(--duration-fast)] ease-[var(--ease-out)]',
        selected ? SELECTED_SURFACE : 'bg-transparent hover:bg-[rgb(var(--ink-rgb)/0.05)]',
      )}
    >
      {/* The rail runs through every row; it stops at the dot of the first and the last */}
      <span aria-hidden className="relative grid h-full place-items-center self-stretch">
        <span
          className={clsx(
            'absolute start-1/2 w-0.5 -translate-x-1/2 rtl:translate-x-1/2 bg-[rgb(var(--ink-rgb)/0.14)]',
            first ? 'top-1/2' : '-top-1',
            last ? 'bottom-1/2' : '-bottom-1',
          )}
        />
        <span
          className={clsx(
            'relative rounded-full',
            plus ? 'size-2' : 'size-3 ring-3 ring-[var(--glass-inset-bg)]',
            selected ? 'bg-accent' : plus ? 'bg-[rgb(var(--ink-rgb)/0.3)]' : 'bg-fg-2',
          )}
        />
      </span>
      <VersionLogo version={version} decorative className="h-9 max-w-full justify-self-center text-[0.625rem]" />
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span id={`${id}-name`} className="truncate text-sm font-semibold" translate="no">
            {version}
          </span>
          {newest && (
            <span
              id={`${id}-newest`}
              className="shrink-0 rounded-[var(--radius-sm)] bg-accent-subtle px-1.5 py-0.5 text-[0.6875rem] font-semibold leading-none text-accent-strong"
            >
              {m.versions_picker_newest({}, { locale })}
            </span>
          )}
        </span>
        {date && (
          <time id={`${id}-date`} dateTime={releaseDate} className="text-xs text-fg-2 num">
            {date}
          </time>
        )}
      </span>
      <span
        aria-hidden
        className={clsx(
          'grid size-5 place-items-center rounded-[var(--radius-sm)] transition-[opacity,background-color] duration-[var(--duration-fast)] ease-[var(--ease-out)]',
          selected
            ? 'bg-accent-strong text-on-accent'
            : multiple
              ? 'border border-solid border-[rgb(var(--ink-rgb)/0.25)]'
              : 'opacity-0',
        )}
      >
        {selected && <MdiCheck className="size-3.5" />}
      </span>
    </button>
  )
}

/**
 * Every version on one vertical timeline, newest at the top: the でらっくす era, then the classic era, each under a
 * heading that stays in view and carries its years (and, choosing several, how many of its versions are chosen).
 * Up is newer and down is older everywhere, as on the daily puzzle's ↑ and ↓.
 */
const VersionTimeline: FC<{
  label: string
  multiple: boolean
  options: VersionPickerOption[]
  onPick: (option: VersionPickerOption) => void
}> = ({ label, multiple, options, onPick }) => {
  const locale = useLocale()
  const id = useId()
  const releaseDates = useVersionReleaseDates()
  const byVersion = new Map(options.map((option) => [option.version, option]))
  const ordered = versionsNewestFirst([...byVersion.keys()]).map((version) => byVersion.get(version)!)
  const stop = tabStopKey(ordered)
  const eras = VERSION_ERAS.map((era) => ({
    era,
    options: ordered.filter((option) => versionEraOf(option.version) === era),
  })).filter(({ options }) => options.length > 0)

  return (
    // A listbox of buttons, as above: the options take focus, not the list
    // oxlint-disable-next-line jsx-a11y/interactive-supports-focus
    <div
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="listbox"
      aria-label={label}
      aria-multiselectable={multiple || undefined}
      onKeyDown={moveTileFocus}
      className="flex flex-col gap-3"
    >
      {eras.map(({ era, options: inEra }) => {
        const headingId = `${id}-${era}`
        const chosen = inEra.filter((option) => option.selected).length
        return (
          <div
            key={era}
            // An era of the listbox: <optgroup> holds only <option>
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            role="group"
            aria-labelledby={headingId}
            className="flex flex-col gap-1"
          >
            <div
              id={headingId}
              className="sticky top-0 z-1 -mx-1 flex items-baseline gap-2 rounded-[var(--radius-md)] bg-surface/80 px-2 py-1.5 backdrop-blur-md"
            >
              <span className="text-sm font-semibold text-fg-1">{ERA_LABELS[era]({}, { locale })}</span>
              <span className="text-xs text-fg-2 num">{ERA_RANGES[era]({}, { locale })}</span>
              {multiple && <span className="ms-auto text-xs text-fg-2 num">{`${chosen}/${inEra.length}`}</span>}
            </div>
            <ul role="none" className="m-0 flex list-none flex-col gap-0.5 p-0">
              {inEra.map((option, index) => (
                <li key={option.key} role="none">
                  <VersionTimelineRow
                    option={option}
                    multiple={multiple}
                    tabStop={option.key === stop}
                    releaseDate={releaseDates.get(option.version)}
                    first={index === 0}
                    last={index === inEra.length - 1}
                    onPick={onPick}
                  />
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </div>
  )
}

/** When each version came out in Japan, from the catalog */
const useVersionReleaseDates = () => {
  const { versions } = useCatalogDocument()
  return useMemo(
    () => new Map(versions.flatMap((element) => (element.releaseDate ? [[element.version, element.releaseDate]] : []))),
    [versions],
  )
}

/**
 * The one way to choose game versions, everywhere on the site. It opens as a bottom sheet on phones and a dialog on
 * larger screens, with every version on one vertical timeline, newest at the top, grouped by era and dated.
 *
 * Single choice (`multiple` unset): picking a version calls `onPick`, and the caller closes the picker. Multiple
 * choice: versions toggle, with select-all and clear; the caller keeps the draft and applies it when the picker closes.
 */
export const VersionPicker: FC<{
  open: boolean
  onClose: () => void
  title: string
  options: VersionPickerOption[]
  onPick: (option: VersionPickerOption) => void
  multiple?: boolean
  onSelectAll?: () => void
  onClear?: () => void
  /** Choices shown above the timeline, as tiles (the regional releases) */
  featured?: { title: string; options: VersionPickerOption[] }
  /** The heading of the timeline when there are featured choices above it */
  pagesTitle?: string
  /** A note under the choices */
  footnote?: ReactNode
  /** Runs once the picker has finished closing */
  onExited?: () => void
}> = ({ open, onClose, title, onExited, ...props }) => (
  <ResponsiveDialog
    open={open}
    setOpen={(next) => !next && onClose()}
    title={title}
    maxWidth="sm"
    drawerHeight="auto"
    onExited={onExited}
  >
    {() => <VersionPickerContent {...props} title={title} onClose={onClose} />}
  </ResponsiveDialog>
)

const VersionPickerContent: FC<{
  title: string
  options: VersionPickerOption[]
  onPick: (option: VersionPickerOption) => void
  onClose: () => void
  multiple?: boolean
  onSelectAll?: () => void
  onClear?: () => void
  featured?: { title: string; options: VersionPickerOption[] }
  pagesTitle?: string
  footnote?: ReactNode
}> = ({ title, options, onPick, onClose, multiple = false, onSelectAll, onClear, featured, pagesTitle, footnote }) => {
  const locale = useLocale()
  const root = useRef<HTMLDivElement>(null)
  const pagesTitleId = useId()

  // Focus starts on the selected choice, scrolled to the middle, so arrows and Enter work at once and the versions
  // around it, newer above and older below, are in view
  useEffect(() => {
    const tiles = [...(root.current?.querySelectorAll<HTMLElement>(TILE_SELECTOR) ?? [])]
    const target = tiles.find((tile) => tile.dataset.selected !== undefined) ?? tiles[0]
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'center' })
  }, [])

  const selectedCount = options.filter((option) => option.selected).length

  return (
    <div ref={root} data-version-picker="" className="flex flex-col gap-4">
      {featured && featured.options.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-sm font-semibold text-fg-2">{featured.title}</h3>
          <VersionTileList label={featured.title} multiple={multiple} options={featured.options} onPick={onPick} />
        </section>
      )}

      <section className="flex flex-col gap-2" aria-labelledby={pagesTitle ? pagesTitleId : undefined}>
        {pagesTitle && (
          <h3 id={pagesTitleId} className="m-0 text-sm font-semibold text-fg-2 text-pretty">
            {pagesTitle}
          </h3>
        )}
        <p className="m-0 flex items-center gap-1.5 text-xs text-fg-2">
          <MdiArrowUp aria-hidden className="size-3.5 shrink-0" />
          <span className="text-pretty">{m.versions_picker_order({}, { locale })}</span>
        </p>
        <VersionTimeline label={pagesTitle ?? title} multiple={multiple} options={options} onPick={onPick} />
      </section>

      {footnote}

      {multiple && (
        <div className="sticky bottom-0 z-1 -mx-1 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[var(--radius-md)] bg-surface/80 p-1 backdrop-blur-md">
          <output className="w-full px-1 text-xs text-fg-2 num" aria-live="polite">
            {m.versions_picker_selectedCount({ count: selectedCount, total: options.length }, { locale })}
          </output>
          <button type="button" className={PICKER_TEXT_BUTTON} onClick={onSelectAll}>
            {m.versions_picker_selectAll({}, { locale })}
          </button>
          <button type="button" className={PICKER_TEXT_BUTTON} onClick={onClear} disabled={selectedCount === 0}>
            {m.versions_picker_clear({}, { locale })}
          </button>
          <button
            type="button"
            className="ms-auto min-h-10 cursor-pointer rounded-[var(--radius-md)] border-0 bg-accent-strong px-4 font-inherit text-sm font-semibold text-on-accent"
            onClick={onClose}
          >
            {m.versions_picker_done({}, { locale })}
          </button>
        </div>
      )}
    </div>
  )
}

const PICKER_TEXT_BUTTON =
  'min-h-10 cursor-pointer rounded-[var(--radius-md)] border border-solid border-[var(--glass-border)] bg-surface/40 px-3 font-inherit text-sm text-fg-1 hover:bg-surface/70 disabled:cursor-default disabled:opacity-50'

/**
 * Opens a version picker: what is chosen now (a logo, or a few) and a ▾. A real button with a 44px hit area; it says
 * it opens a dialog and whether it is open.
 */
export const VersionPickerTrigger = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { expanded: boolean; chevronClassName?: string }
>(({ expanded, className, chevronClassName, children, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-haspopup="dialog"
    aria-expanded={expanded}
    {...props}
    className={clsx(
      'relative inline-flex min-h-11 cursor-pointer items-center gap-2 border-0 font-inherit text-fg-1 text-start',
      className,
    )}
  >
    {children}
    <MdiChevronDown aria-hidden className={clsx('size-5 shrink-0 text-fg-2', chevronClassName)} />
  </button>
))
VersionPickerTrigger.displayName = 'VersionPickerTrigger'

/**
 * What a multiple-choice trigger shows: "All versions" when nothing is left out, else the logos of the first few
 * chosen versions and how many more.
 */
export const VersionSelectionSummary: FC<{ selected: readonly VersionEnum[]; all: boolean; allLabel: string }> = ({
  selected,
  all,
  allLabel,
}) => {
  const locale = useLocale()
  if (all) return <span className="text-sm font-medium">{allLabel}</span>
  if (selected.length === 0) return <span className="text-sm text-fg-2">{m.versions_picker_none({}, { locale })}</span>
  // Two logos on phones and three from sm up, so the logos, the count and the chevron never overlap at 320px. Both
  // counts render and CSS picks one, which keeps SSR and the first client render identical.
  const shown = selected.slice(0, 3)
  const more = (visible: number) =>
    selected.length > visible ? m.versions_picker_more({ count: selected.length - visible }, { locale }) : null
  const phoneMore = more(2)
  const wideMore = more(3)
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
        {shown.map((version, index) => (
          <span key={version} className={clsx('shrink-0', index === 2 ? 'hidden sm:flex' : 'flex')}>
            <VersionLogo version={version} decorative className="h-7 text-[0.5625rem]" />
          </span>
        ))}
      </span>
      {phoneMore && <span className="shrink-0 text-sm text-fg-2 num sm:hidden">{phoneMore}</span>}
      {wideMore && <span className="hidden shrink-0 text-sm text-fg-2 num sm:inline">{wideMore}</span>}
    </span>
  )
}

const isDefined = <T,>(value: T | null | undefined): value is T => value != null

/**
 * A version filter: a trigger with the current choice that opens the multiple-choice picker. Changes are a draft
 * until the picker closes, so "clear, then pick a few" never empties the list behind it; the caller gets the draft and
 * decides what an empty or a complete choice means.
 */
export const VersionMultiSelect: FC<{
  /** The versions on offer, in any order */
  available: readonly VersionEnum[]
  /** The versions chosen now; versions not on offer are ignored */
  value: readonly VersionEnum[]
  onChange: (value: VersionEnum[]) => void
  /** Names the trigger and the picker */
  label: string
  allLabel: string
  className?: string
}> = ({ available, value, onChange, label, allLabel, className }) => {
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<VersionEnum[]>([])

  const chosen = useMemo(() => available.filter((version) => value.includes(version)), [available, value])
  const all = chosen.length === available.length
  // Newest first, each PLUS before its base, like the lists
  const summary = useMemo(
    () => pairVersions(chosen).flatMap((pair) => [pair.plus, pair.base].filter(isDefined)),
    [chosen],
  )

  const openPicker = () => {
    setDraft(chosen)
    setOpen(true)
  }
  const close = () => {
    setOpen(false)
    if (draft.length !== chosen.length || draft.some((version) => !chosen.includes(version))) onChange(draft)
  }

  const options = available.map((version) => ({ key: version, version, selected: draft.includes(version) }))
  const current = all ? allLabel : chosen.length === 0 ? m.versions_picker_none({}, { locale }) : summary.join(', ')

  return (
    <>
      <VersionPickerTrigger
        expanded={open}
        onClick={openPicker}
        aria-label={`${label}: ${current}`}
        className={clsx(
          'glass-inset w-full max-w-sm justify-between px-3 py-1.5 transition-colors duration-[var(--duration-fast)] hover:bg-surface/70',
          className,
        )}
      >
        <VersionSelectionSummary selected={summary} all={all} allLabel={allLabel} />
      </VersionPickerTrigger>
      <VersionPicker
        open={open}
        onClose={close}
        title={label}
        multiple
        options={options}
        onPick={(option) =>
          setDraft((list) =>
            list.includes(option.version)
              ? list.filter((version) => version !== option.version)
              : [...list, option.version],
          )
        }
        onSelectAll={() => setDraft([...available])}
        onClear={() => setDraft([])}
      />
    </>
  )
}