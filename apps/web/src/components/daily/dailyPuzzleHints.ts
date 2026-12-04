import type { DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import {
  type CategoryEnum,
  DifficultyEnum,
  VERSION_ID_MAP,
  VERSION_SORT_ORDER,
  type VersionEnum,
} from '@gekichumai/dxdata'
import { DAILY_NEAR_LIMITS } from '@gekichumai/maimai-domain'
import { CONSTANT_TABLE_LEVELS, type ConstantTableLevel } from '@/components/chartDiscovery/constantTables'
import type { SheetFilterPreset } from '@/components/sheet/sheetFilterLink'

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

const LEVEL_FLOOR = 1
const LEVEL_CEILING = 15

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
/**
 * The chart search with every filter the hints allow, for the panel's "search with all of this" link; null when the
 * hints allow none. BPM has no filter, so it stays in the panel's text.
 *
 * The version clue is the song's version (the one it first appeared in), but the chart search filters each chart by
 * the chart's own version, and the level clue is the hardest MASTER chart, which can be a DX chart added versions
 * later. Both at once can leave every chart of the answer out (ネコ日和。: STD MASTER 12.6 in maimai, DX MASTER 13.7 in
 * PRiSM PLUS), so with a level filter the link leaves the versions out: the level clue narrows more, and the version
 * row links its own pages.
 */
export function dailyPuzzleSearchPreset(hints: DailyPuzzleHints): SheetFilterPreset | null {
  const preset: SheetFilterPreset = {}
  if (hints.genre) preset.categories = [hints.genre as CategoryEnum]
  if (hints.level) {
    preset.internalLevelValue = { min: hints.level.min, max: hints.level.max }
    // The level clue is the MASTER chart's
    preset.difficulties = [DifficultyEnum.Master]
  } else if (hints.versions) {
    preset.versions = hints.versions
  }
  return Object.keys(preset).length ? preset : null
}