import type { DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import type { CategoryEnum } from '@gekichumai/dxdata'
import { type FC, type ReactNode, useEffect, useId, useMemo, useState } from 'react'
import IconMdiChevronDown from '~icons/mdi/chevron-down'
import IconMdiLightbulbOnOutline from '~icons/mdi/lightbulb-on-outline'
import IconMdiMagnify from '~icons/mdi/magnify'
import { constantTablePath } from '@/components/chartDiscovery/constantTables'
import { versionPagePath } from '@/components/chartDiscovery/versionPages'
import { InternalLink } from '@/components/global/InternalLink'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { type SheetFilterLinkSearch, sheetFilterLinkSearch } from '@/components/sheet/sheetFilterLink'
import { z } from 'zod'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { m } from '@/paraglide/messages'
import { persisted } from '@/utils/persisted'
import { useCompleteSongCatalog } from '@/catalog/CatalogContext'
import { useAppContextDXDataVersion } from '@/models/context/useAppContext'
import {
  dailyPuzzleHints,
  dailyPuzzleSearchPreset,
  hasDailyPuzzleHints,
  LEVEL_CEILING,
  LEVEL_FLOOR,
} from './dailyPuzzleHints'

/** The panel appears after this many guesses without the answer… */
export const HINT_PANEL_FROM_GUESS = 3
/** …and opens by itself from this many on */
export const HINT_PANEL_OPEN_FROM_GUESS = 6
/** More version pages than this and the row links the version index instead of each page */
const MAX_VERSION_LINKS = 6
/** More internal level tables than this and the row shows just the range */
const MAX_TABLE_LINKS = 3

/**
 * Whether the panel is open for today's puzzle, and whether it has already opened by itself. Kept in localStorage next
 * to the daily state, so a reload keeps a fold and the panel opens by itself, and reports `trigger: auto`, once per
 * puzzle. Only the latest puzzle is kept; where storage is refused, `persisted` keeps it for the page's life.
 */
const panelStored = persisted(
  'dxrating.daily.hintPanel',
  z.object({ puzzle: z.number(), open: z.boolean(), autoOpened: z.boolean() }),
  null,
)
type PanelState = { open: boolean; autoOpened: boolean }
const readPanel = (puzzle: number): PanelState | null => {
  const stored = panelStored.get()
  return stored?.puzzle === puzzle ? stored : null
}
const writePanel = (puzzle: number, state: PanelState) => panelStored.set({ puzzle, ...state })

type HintTarget = Parameters<typeof captureAnalyticsEvent<'daily_puzzle_hint_link_opened'>>[1]['target']

const searchHref = (search: SheetFilterLinkSearch & { q?: string }) => {
  const query = (Object.entries(search) as [string, string | undefined][])
    .filter((entry): entry is [string, string] => !!entry[1])
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')
  return `/?${query}`
}

const CHIP_CLASS =
  'inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[rgb(var(--ink-rgb)/0.06)] px-2 py-0.5 text-xs font-semibold text-fg-1 no-underline transition-[background-color] duration-150 hover:bg-[rgb(var(--ink-rgb)/0.1)]'

const HintRow: FC<{ label: string; children: ReactNode }> = ({ label, children }) => (
  <>
    <dt className="pt-0.5 text-xs leading-normal text-fg-2">{label}</dt>
    <dd className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">{children}</dd>
  </>
)

/**
 * When the player is stuck: what their own guesses already say about the answer, gathered in one place, with links to
 * the site's pages (a filtered chart search, version pages, internal level tables) where they can look it up. It
 * tells nothing the board does not (see dailyPuzzleHints.ts).
 */
export const DailyPuzzleHintPanel: FC<{ puzzleNumber: number; guesses: DailyGuessFeedbackDto[] }> = (props) => (
  // A new puzzle starts from its own stored state, not from the previous puzzle's
  <HintPanel key={props.puzzleNumber} {...props} />
)

const HintPanel: FC<{ puzzleNumber: number; guesses: DailyGuessFeedbackDto[] }> = ({ puzzleNumber, guesses }) => {
  const locale = useLocale()
  const contentId = useId()
  const hints = useMemo(() => dailyPuzzleHints(guesses), [guesses])
  const version = useAppContextDXDataVersion()
  const catalog = useCompleteSongCatalog()
  // The "search with all of this" link, built against the visitor's own catalog (game version and region)
  const allPreset = useMemo(() => dailyPuzzleSearchPreset(hints, { version, catalog }), [hints, version, catalog])
  const guessCount = guesses.length
  const shown = guessCount >= HINT_PANEL_FROM_GUESS && hasDailyPuzzleHints(hints)
  const autoOpen = shown && guessCount >= HINT_PANEL_OPEN_FROM_GUESS
  // What the player left it at; open from the first render when it is about to open by itself, so it does not flash
  const [open, setOpen] = useState(() => {
    const stored = readPanel(puzzleNumber)
    return (stored?.open ?? false) || (autoOpen && !stored?.autoOpened)
  })

  // Opens by itself once per puzzle, when the player reaches the later guesses (on this page or before a reload). A
  // player who folds it afterwards keeps it folded. Only an actual opening counts as `trigger: auto`: a panel the
  // player already opened by hand was reported as `toggle`
  useEffect(() => {
    if (!autoOpen) return
    const stored = readPanel(puzzleNumber)
    if (stored?.autoOpened) return
    writePanel(puzzleNumber, { open: true, autoOpened: true })
    setOpen(true)
    if (stored?.open) return
    captureAnalyticsEvent('daily_puzzle_hint_shown', {
      puzzle_number: puzzleNumber,
      guess_count: guessCount,
      trigger: 'auto',
    })
  }, [autoOpen, guessCount, puzzleNumber])

  if (!shown) return null

  const track = (target: HintTarget) => () =>
    captureAnalyticsEvent('daily_puzzle_hint_link_opened', {
      puzzle_number: puzzleNumber,
      guess_count: guessCount,
      target,
    })

  const range = (min: number | null, max: number | null, format: (value: number) => string) => {
    if (min !== null && max !== null) {
      return min === max ? format(min) : m.daily_hint_range({ min: format(min), max: format(max) }, { locale })
    }
    if (min !== null) return m.daily_hint_atLeast({ min: format(min) }, { locale })
    return m.daily_hint_atMost({ max: format(max ?? 0) }, { locale })
  }
  // A level range that reaches the lowest or highest internal level is open at that end: "13.0 or less"
  const levelText = hints.level
    ? range(
        hints.level.min <= LEVEL_FLOOR && hints.level.max > hints.level.min ? null : hints.level.min,
        hints.level.max >= LEVEL_CEILING && hints.level.max > hints.level.min ? null : hints.level.max,
        (value) => value.toFixed(1),
      )
    : null
  const versions = hints.versions

  return (
    <MaterialSurface variant="thin" className="flex flex-col gap-3 p-3" data-testid="daily-hint-panel">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => {
          const next = !open
          setOpen(next)
          writePanel(puzzleNumber, { open: next, autoOpened: readPanel(puzzleNumber)?.autoOpened ?? false })
          if (next) {
            captureAnalyticsEvent('daily_puzzle_hint_shown', {
              puzzle_number: puzzleNumber,
              guess_count: guessCount,
              trigger: 'toggle',
            })
          }
        }}
        className="-m-1 flex items-center gap-2 rounded-[var(--radius-sm)] border-none bg-transparent p-1 text-left font-[inherit] text-sm font-semibold text-fg-1 outline-offset-2 hover:bg-[rgb(var(--ink-rgb)/0.04)]"
      >
        <IconMdiLightbulbOnOutline aria-hidden className="size-4.5 shrink-0 text-[var(--status-warning)]" />
        <span className="min-w-0 flex-1">{m.daily_hint_toggle({}, { locale })}</span>
        <IconMdiChevronDown
          aria-hidden
          className={`size-5 shrink-0 text-fg-2 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      <div id={contentId} className={open ? 'flex flex-col gap-3' : 'hidden'}>
        <p className="m-0 text-xs leading-normal text-fg-2 text-pretty">{m.daily_hint_intro({}, { locale })}</p>
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-2.5 text-sm">
          {hints.genre && (
            <HintRow label={m.daily_clue_genre({}, { locale })}>
              <span lang="ja" className="font-semibold">
                {hints.genre}
              </span>
              <InternalLink
                href={searchHref(sheetFilterLinkSearch({ categories: [hints.genre as CategoryEnum] }))}
                onClick={track('genre')}
                className={CHIP_CLASS}
              >
                <IconMdiMagnify aria-hidden className="size-3.5" />
                {m.daily_hint_genreLink({}, { locale })}
              </InternalLink>
            </HintRow>
          )}
          {versions && (
            <HintRow label={m.daily_clue_version({}, { locale })}>
              <span className="font-semibold">
                {versions.length === 1
                  ? versions[0]
                  : m.daily_hint_range({ min: versions[0]!, max: versions.at(-1)! }, { locale })}
              </span>
              {versions.length <= MAX_VERSION_LINKS ? (
                versions.map((version) => (
                  <InternalLink
                    key={version}
                    href={versionPagePath(version)}
                    onClick={track('version')}
                    className={CHIP_CLASS}
                    aria-label={m.versions_chartLink({ version }, { locale })}
                  >
                    {version}
                  </InternalLink>
                ))
              ) : (
                <InternalLink href="/versions" onClick={track('versions')} className={CHIP_CLASS}>
                  {m.daily_hint_allVersions({}, { locale })}
                </InternalLink>
              )}
            </HintRow>
          )}
          {hints.level && (
            <HintRow label={m.daily_hint_level({}, { locale })}>
              <span className="font-semibold num">{levelText}</span>
              {hints.level.tables.length <= MAX_TABLE_LINKS &&
                hints.level.tables.map((level) => (
                  <InternalLink
                    key={level}
                    href={constantTablePath(level)}
                    onClick={track('constants')}
                    className={`${CHIP_CLASS} num`}
                    aria-label={m.constants_chartLink({ level }, { locale })}
                  >
                    {m.constants_index_level({ level }, { locale })}
                  </InternalLink>
                ))}
            </HintRow>
          )}
          {hints.bpm && (
            <HintRow label={m.sheet_details_bpm({}, { locale })}>
              <span className="font-semibold num">{range(hints.bpm.min, hints.bpm.max, String)}</span>
            </HintRow>
          )}
          {hints.artist && (
            <HintRow label={m.daily_clue_artist({}, { locale })}>
              <span lang="ja" className="font-semibold break-words">
                {hints.artist}
              </span>
              {/* No filter of its own, but the list starts from the defaults (`filters=default`): filters this tab saved
                  earlier (Re:MASTER only, 14+) would leave the answer's charts out of the artist's list */}
              <InternalLink
                href={searchHref({ q: hints.artist, ...sheetFilterLinkSearch({}) })}
                onClick={track('artist')}
                className={CHIP_CLASS}
              >
                <IconMdiMagnify aria-hidden className="size-3.5" />
                {m.daily_hint_artistLink({}, { locale })}
              </InternalLink>
            </HintRow>
          )}
        </dl>
        {allPreset && (
          <InternalLink
            href={searchHref(sheetFilterLinkSearch(allPreset))}
            onClick={track('search')}
            className="link self-start text-sm font-semibold"
          >
            {m.daily_hint_searchAll({}, { locale })}
            <span aria-hidden> →</span>
          </InternalLink>
        )}
      </div>
    </MaterialSurface>
  )
}