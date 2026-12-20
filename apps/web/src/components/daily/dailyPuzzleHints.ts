import type { ChartPuzzleHintsDto, DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import { CategoryEnum, DifficultyEnum, VERSION_ID_MAP, VERSION_SORT_ORDER, type VersionEnum } from '@gekichumai/dxdata'
import {
  DAILY_NEAR_LIMITS,
  dailyPuzzleLevelSheet,
  type SheetIdentity,
  type SongCatalog,
} from '@gekichumai/maimai-domain'
import { CONSTANT_TABLE_LEVELS, type ConstantTableLevel } from '@/components/chartDiscovery/constantTables'
import type { SheetFilterLinkSearch, SheetFilterPreset } from '@/components/sheet/sheetFilterLink'

/**
 * What a player's own guesses already say about the answer, for the daily puzzle's hint panel (gekichumai/meta#99).
 * Every value here follows from the verdicts the player has seen, read with the same near limits the server judged
 * them by (`DAILY_NEAR_LIMITS`), so a hint never tells more than the board does: it only gathers it in one place and
 * points at pages where the player can look the song up.
 */
export interface DailyPuzzleHints {
  /** The genre a guess matched */
  genre: string | null
  /** The versions the answer can be from, oldest first; null while every version is still possible */
  versions: VersionEnum[] | null
  /** The BPM range; an open end is null. Null while nothing is known */
  bpm: { min: number | null; max: number | null } | null
  /** The MASTER internal level range, and the internal level tables that cover it. Null while nothing is known */
  level: { min: number; max: number; tables: ConstantTableLevel[] } | null
  /** The artist a guess matched */
  artist: string | null
}

type Bounds = { min: number; max: number }

/**
 * The range an ordered clue's verdict leaves for the answer's value: `step` is the clue's smallest difference (one
 * version, one BPM, 0.1 internal level), so "near and higher" starts one step above the guess
 */
const boundsOf = (
  value: number | null | undefined,
  verdict: DailyGuessFeedbackDto['bpm']['verdict'],
  direction: DailyGuessFeedbackDto['bpm']['direction'],
  limit: number,
  step: number,
): Bounds | null => {
  if (value === null || value === undefined) return null
  if (verdict === 'match') return { min: value, max: value }
  if (!direction) return null
  const round = (n: number) => Math.round(n * 10) / 10
  const near = verdict === 'near'
  return direction === 'higher'
    ? { min: round(value + (near ? step : limit + step)), max: near ? round(value + limit) : Infinity }
    : { min: near ? round(value - limit) : -Infinity, max: round(value - (near ? step : limit + step)) }
}

const intersect = (ranges: (Bounds | null)[]): Bounds | null => {
  let result: Bounds | null = null
  for (const range of ranges) {
    if (!range) continue
    result = result ? { min: Math.max(result.min, range.min), max: Math.min(result.max, range.max) } : range
  }
  // Contradicting verdicts cannot come from one answer; say nothing rather than something wrong
  return result && result.min <= result.max ? result : null
}

/** The lowest and highest internal levels: a level range that reaches one is open at that end */
export const LEVEL_FLOOR = 1
export const LEVEL_CEILING = 15

/** The level label (13, 13+) of an internal level: x.6 to x.9 are "+" */
const levelLabelOf = (internalLevel: number) => {
  const whole = Math.floor(internalLevel + 1e-9)
  const tenths = Math.round((internalLevel - whole) * 10)
  return whole < LEVEL_CEILING && tenths >= 6 ? `${whole}+` : `${whole}`
}

/** The internal level tables whose levels the range touches, highest first as the tables are listed */
const tablesCovering = ({ min, max }: Bounds): ConstantTableLevel[] => {
  const labels = new Set<string>()
  for (let tenths = Math.round(min * 10); tenths <= Math.round(max * 10); tenths++)
    labels.add(levelLabelOf(tenths / 10))
  return CONSTANT_TABLE_LEVELS.filter((level) => labels.has(level))
}

export function dailyPuzzleHints(guesses: readonly DailyGuessFeedbackDto[]): DailyPuzzleHints {
  const versionIds = intersect(
    guesses.map(({ version }) =>
      boundsOf(VERSION_ID_MAP.get(version.value), version.verdict, version.direction, DAILY_NEAR_LIMITS.version, 1),
    ),
  )
  const versions = versionIds
    ? VERSION_SORT_ORDER.filter((version) => {
        const id = VERSION_ID_MAP.get(version)!
        return id >= versionIds.min && id <= versionIds.max
      })
    : []

  const bpm = intersect(
    guesses.map(({ bpm }) => boundsOf(bpm.value, bpm.verdict, bpm.direction, DAILY_NEAR_LIMITS.bpm, 1)),
  )

  const levelBounds = intersect(
    guesses.map(({ level }) =>
      boundsOf(level.internalLevel, level.verdict, level.direction, DAILY_NEAR_LIMITS.level, 0.1),
    ),
  )
  const level = levelBounds && {
    min: Math.max(levelBounds.min, LEVEL_FLOOR),
    max: Math.min(levelBounds.max, LEVEL_CEILING),
  }

  return {
    genre: guesses.find((guess) => guess.genre.verdict === 'match')?.genre.value ?? null,
    versions: versions.length > 0 && versions.length < VERSION_SORT_ORDER.length ? (versions as VersionEnum[]) : null,
    bpm:
      bpm && (Number.isFinite(bpm.min) || Number.isFinite(bpm.max))
        ? { min: Number.isFinite(bpm.min) ? bpm.min : null, max: Number.isFinite(bpm.max) ? bpm.max : null }
        : null,
    level:
      level && level.min <= level.max && (level.min > LEVEL_FLOOR || level.max < LEVEL_CEILING)
        ? { ...level, tables: tablesCovering(level) }
        : null,
    artist: guesses.find((guess) => guess.artist.verdict === 'match')?.artist.value ?? null,
  }
}

/** Whether the hints know anything at all */
export const hasDailyPuzzleHints = (hints: DailyPuzzleHints) =>
  Boolean(hints.genre || hints.versions || hints.bpm || hints.level || hints.artist)

/** The catalog a visitor's chart list shows: the one of their game version and region */
type VisitorCatalog = Pick<SongCatalog, 'songs' | 'sheets' | 'getByIdentity'>

const sheetsBySongCache = new WeakMap<VisitorCatalog['sheets'], Map<string, VisitorCatalog['sheets'][number][]>>()
/** A catalog's charts by song */
const sheetsBySong = (catalog: VisitorCatalog) => {
  let bySong = sheetsBySongCache.get(catalog.sheets)
  if (!bySong) {
    bySong = new Map()
    for (const sheet of catalog.sheets) {
      const songSheets = bySong.get(sheet.songId)
      if (songSheets) songSheets.push(sheet)
      else bySong.set(sheet.songId, [sheet])
    }
    sheetsBySongCache.set(catalog.sheets, bySong)
  }
  return bySong
}

/**
 * The internal level range to filter the visitor's chart list by, so that it keeps every song the level clue allows;
 * null when no MASTER level range can (the caller then leaves the level and difficulty filters out).
 *
 * The clue compares the sheet's own internal level in the catalog document (`dailyPuzzleLevelSheet`), the same for
 * every player, but the chart list shows the visitor's catalog, whose region and game version can rate a chart
 * otherwise (前前前世: MASTER 13.3 in the document, 13.0 on CN's PRiSM PLUS). So the range is widened to the visitor's
 * own values of every song's level chart that the clue range (and the genre, when known) allows; it is the clue range
 * itself where the visitor's catalog agrees with the document.
 *
 * The list also never shows a chart newer than the visitor's game version, under any filter. The level chart is the
 * song's hardest MASTER, which can be a DX chart added later than the visitor's version (怪盗Rのテーマ: DX MASTER 13.2
 * from CiRCLE, which CN's PRiSM PLUS does not have; its STD MASTER is 12.7). Such a song shows in the list by its
 * other MASTER charts, so the range is widened by those instead. A song the visitor's list shows only without a
 * MASTER chart cannot be kept by a MASTER level filter at all, and the range is null.
 */
export function dailyPuzzleListLevelRange(
  level: Bounds,
  genre: string | null,
  visitor: { version: VersionEnum; catalog: VisitorCatalog },
): Bounds | null {
  const { catalog } = visitor
  const visitorVersionId = VERSION_ID_MAP.get(visitor.version) ?? 0
  const listed = (sheet: { version: string }) =>
    (VERSION_ID_MAP.get(sheet.version as VersionEnum) ?? Infinity) <= visitorVersionId
  let { min, max } = level
  const widen = (value: number) => {
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  for (const song of catalog.songs) {
    if (genre && song.category !== genre) continue
    const sheet = dailyPuzzleLevelSheet(song)
    if (!sheet || sheet.internalLevelValue < level.min - 1e-9 || sheet.internalLevelValue > level.max + 1e-9) continue
    const own = catalog.getByIdentity({
      songId: song.id,
      type: sheet.type,
      difficulty: sheet.difficulty,
    } as SheetIdentity)
    if (own && listed(own)) {
      widen(own.internalLevelValue)
      continue
    }
    const songSheets = sheetsBySong(catalog).get(song.id)?.filter(listed)
    // Not in the visitor's list at all: no filter can show it
    if (!songSheets?.length) continue
    const masters = songSheets.filter(
      (candidate) => !candidate.isTypeUtage && candidate.difficulty === DifficultyEnum.Master,
    )
    if (!masters.length) return null
    for (const master of masters) widen(master.internalLevelValue)
  }
  return { min, max }
}

/**
 * The chart search with every filter the hints allow, for the panel's "search with all of this" link; null when the
 * hints allow none. BPM has no filter, so it stays in the panel's text. The search lists the visitor's catalog, so the
 * link is built against it (`catalog`, the visitor's game version and region; null until the complete catalog has
 * loaded): its result always holds the answer, when the visitor's list holds it at all.
 *
 * - The level filter is widened to the visitor's values, and to the MASTER charts the visitor's list shows when the
 *   level chart is newer than their game version (`dailyPuzzleListLevelRange`). Until the catalog has loaded, those
 *   are unknown, and the link leaves the level out.
 * - The version clue is the song's version (the one it first appeared in), but the chart search filters each chart by
 *   the chart's own version, and the level clue is the hardest MASTER chart, which can be a DX chart added versions
 *   later. Both at once can leave every chart of the answer out (ネコ日和。: STD MASTER 12.6 in maimai, DX MASTER 13.7
 *   in PRiSM PLUS), so with a level filter the link leaves the versions out: the level clue narrows more, and the
 *   version row links its own pages.
 * - The search drops versions newer than the visitor's game version from a version filter, which would drop the
 *   answer when it is from one of them; the link then leaves the versions out too.
 */
export function dailyPuzzleSearchPreset(
  hints: DailyPuzzleHints,
  visitor: { version: VersionEnum; catalog: VisitorCatalog | null },
): SheetFilterPreset | null {
  const preset: SheetFilterPreset = {}
  if (hints.genre) preset.categories = [hints.genre as CategoryEnum]
  const visitorVersionId = VERSION_ID_MAP.get(visitor.version) ?? 0
  const levelRange =
    hints.level && visitor.catalog
      ? dailyPuzzleListLevelRange(hints.level, hints.genre, { version: visitor.version, catalog: visitor.catalog })
      : null
  if (levelRange) {
    preset.internalLevelValue = levelRange
    // The level clue is the MASTER chart's
    preset.difficulties = [DifficultyEnum.Master]
  } else if (hints.versions?.every((version) => (VERSION_ID_MAP.get(version) ?? Infinity) <= visitorVersionId)) {
    preset.versions = hints.versions
  }
  return Object.keys(preset).length ? preset : null
}

const KNOWN_CATEGORIES = new Set<string>(Object.values(CategoryEnum))

/** Build the chart-search href (`/?...`) for a filter link search object. */
export const sheetFilterSearchHref = (search: SheetFilterLinkSearch & { q?: string }): string => {
  const query = (Object.entries(search) as [string, string | undefined][])
    .filter((entry): entry is [string, string] => !!entry[1])
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')
  return `/?${query}`
}

/** Internal level bounds for a maimai DX level label (`"12+"` → 12.6–12.9, `"12"` → 12.0–12.5, `"15"` → 15.0–15.0). */
export function levelLabelBounds(level: string): Bounds | null {
  const match = /^([1-9]\d?)(\+)?$/.exec(level.trim())
  if (!match) return null
  const whole = Number(match[1])
  const plus = match[2] === '+'
  if (!Number.isInteger(whole) || whole < LEVEL_FLOOR || whole > LEVEL_CEILING) return null
  if (whole === LEVEL_CEILING) return plus ? null : { min: LEVEL_CEILING, max: LEVEL_CEILING }
  if (plus) return whole >= 7 ? { min: whole + 0.6, max: whole + 0.9 } : null
  return whole >= 7 ? { min: whole, max: whole + 0.5 } : { min: whole, max: whole + 0.9 }
}

/**
 * One-click chart search preset for an unlocked chart-puzzle sheet hint (`STD/DX MASTER <level>`).
 * Falls back to raw level bounds while the complete catalog is still loading so the chip is clickable immediately;
 * once loaded, `dailyPuzzleListLevelRange` widens the range for the visitor's version and region.
 */
export function chartPuzzleSheetSearchPreset(
  sheet: NonNullable<ChartPuzzleHintsDto['sheet']>,
  visitor: { version: VersionEnum; catalog: VisitorCatalog | null },
): SheetFilterPreset | null {
  const bounds = levelLabelBounds(sheet.level)
  if (!bounds) return null
  const range = visitor.catalog
    ? dailyPuzzleListLevelRange(bounds, null, { version: visitor.version, catalog: visitor.catalog })
    : bounds
  if (!range) return null
  return { internalLevelValue: range, difficulties: [DifficultyEnum.Master] }
}

/** One-click chart search preset for an unlocked chart-puzzle song hint (`<genre> · <bpmBand> BPM`). */
export function chartPuzzleSongSearchPreset(song: NonNullable<ChartPuzzleHintsDto['song']>): SheetFilterPreset | null {
  if (!KNOWN_CATEGORIES.has(song.genre)) return null
  return { categories: [song.genre as CategoryEnum] }
}

/**
 * Combined chart search preset merging guess-board clues with unlocked chart-puzzle hints (sheet level and song genre),
 * widened against the visitor's catalog so cross-version/regional constant differences never drop the answer.
 * Contradicting level bounds drop the level filter rather than emitting a filter that excludes an unlocked hint.
 */
export function chartPuzzleCombinedSearchPreset(
  guesses: readonly DailyGuessFeedbackDto[],
  unlocked: ChartPuzzleHintsDto,
  visitor: { version: VersionEnum; catalog: VisitorCatalog | null },
): SheetFilterPreset | null {
  const base = dailyPuzzleHints(guesses)
  const genre = base.genre ?? (unlocked.song && KNOWN_CATEGORIES.has(unlocked.song.genre) ? unlocked.song.genre : null)
  const sheetBounds = unlocked.sheet ? levelLabelBounds(unlocked.sheet.level) : null
  const mergedLevelBounds = intersect([base.level ? { min: base.level.min, max: base.level.max } : null, sheetBounds])
  const level = mergedLevelBounds ? { ...mergedLevelBounds, tables: tablesCovering(mergedLevelBounds) } : null
  const merged: DailyPuzzleHints = { ...base, genre, level }
  if (!visitor.catalog && mergedLevelBounds && sheetBounds) {
    return {
      ...(genre ? { categories: [genre as CategoryEnum] } : {}),
      internalLevelValue: mergedLevelBounds,
      difficulties: [DifficultyEnum.Master],
    }
  }
  return dailyPuzzleSearchPreset(merged, visitor)
}