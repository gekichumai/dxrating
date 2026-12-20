import { DifficultyEnum } from '@gekichumai/dxdata'
import { z } from 'zod'
import { persisted, usePersisted } from '@/utils/persisted'

/** Every difficulty, in the game's order */
export const SHEET_DIFFICULTIES: readonly DifficultyEnum[] = Object.values(DifficultyEnum)

/** The difficulties as the game prints them, the same in every language */
export const SHEET_DIFFICULTY_NAMES: Record<DifficultyEnum, string> = {
  [DifficultyEnum.Basic]: 'BASIC',
  [DifficultyEnum.Advanced]: 'ADVANCED',
  [DifficultyEnum.Expert]: 'EXPERT',
  [DifficultyEnum.Master]: 'MASTER',
  [DifficultyEnum.ReMaster]: 'Re:MASTER',
}

/**
 * What the chart list shows until it knows more about the visitor: Expert and above. Every song has a Basic and an
 * Advanced chart, which hardly anyone looks up here, and listing them doubles the rows a song takes.
 */
export const DEFAULT_SHEET_DIFFICULTIES: readonly DifficultyEnum[] = [
  DifficultyEnum.Expert,
  DifficultyEnum.Master,
  DifficultyEnum.ReMaster,
]

/** The given difficulties once each, in the game's order */
export const inGameOrder = (difficulties: Iterable<string>): DifficultyEnum[] => {
  const chosen = new Set(difficulties)
  return SHEET_DIFFICULTIES.filter((difficulty) => chosen.has(difficulty))
}

export interface LevelRange {
  min: number
  max: number
}

/** The whole range of internal levels: the level filter when nothing narrows it */
export const EVERY_LEVEL: LevelRange = { min: 1, max: 15 }

export const sameLevelRange = (a: LevelRange | undefined, b: LevelRange | undefined) =>
  a?.min === b?.min && a?.max === b?.max

/** What "Auto" shows a visitor: its difficulties, and with scores the level range it narrows the list to */
export interface AutoSheetFilters {
  difficulties: readonly DifficultyEnum[]
  /** None without scores: Auto then leaves the level filter alone */
  internalLevelValue?: LevelRange
}

export const DEFAULT_AUTO_SHEET_FILTERS: AutoSheetFilters = { difficulties: DEFAULT_SHEET_DIFFICULTIES }

/** How far above the hardest chart of the Best 50 "Auto" reaches: the charts a player tries next */
const AUTO_LEVEL_HEADROOM = 0.5

const oneDecimal = (value: number) => Math.round(value * 10) / 10

/**
 * What "Auto" shows a player, from the charts of their Best 50: the charts around where they play. The easiest tenth
 * of the Best 50 is left out first, since one old or stray score (a thin new-version bucket fills up with them) would
 * otherwise drag everything down with it. From the rest:
 *
 * - the levels from its easiest chart up to half a level past its hardest;
 * - its lowest difficulty and every difficulty above: a player at 14 gets Master and Re:Master, not Expert.
 *
 * Without scores it is the default difficulties and no level range.
 */
export const autoSheetFilters = (
  best50: readonly { difficulty: string; internalLevelValue: number }[],
): AutoSheetFilters => {
  if (best50.length === 0) return DEFAULT_AUTO_SHEET_FILTERS
  const byLevel = [...best50].sort((a, b) => a.internalLevelValue - b.internalLevelValue)
  const core = byLevel.slice(Math.floor(byLevel.length / 10))
  const ranks = core.map((chart) => SHEET_DIFFICULTIES.indexOf(chart.difficulty as DifficultyEnum))
  const lowest = Math.min(...ranks.filter((rank) => rank >= 0))
  return {
    difficulties: Number.isFinite(lowest) ? SHEET_DIFFICULTIES.slice(lowest) : DEFAULT_SHEET_DIFFICULTIES,
    internalLevelValue: {
      min: oneDecimal(core[0].internalLevelValue),
      max: Math.min(EVERY_LEVEL.max, oneDecimal(core[core.length - 1].internalLevelValue + AUTO_LEVEL_HEADROOM)),
    },
  }
}

export const SHEET_DIFFICULTIES_STORAGE_KEY = 'sheet-list-difficulties'

// The difficulties the visitor picked by hand, kept in this browser; nothing stored means the list follows "Auto"
const storedDifficulties = persisted(
  SHEET_DIFFICULTIES_STORAGE_KEY,
  z.array(z.enum(DifficultyEnum)).min(1).transform(inGameOrder),
  null,
)

/** The stored choice as an effect or event handler reads it: the render-time value is `null` until hydration is over */
export const readChosenSheetDifficulties = (): DifficultyEnum[] | null => storedDifficulties.get()

export const chooseSheetDifficulties = (difficulties: readonly DifficultyEnum[]) => {
  storedDifficulties.set([...difficulties])
}

/** Back to "Auto" */
export const clearChosenSheetDifficulties = () => storedDifficulties.remove()

/** The difficulties the visitor picked by hand, or `null` for "Auto" (and on the server and during hydration) */
export const useChosenSheetDifficulties = (): DifficultyEnum[] | null => usePersisted(storedDifficulties)[0]

export const sameDifficulties = (a: readonly DifficultyEnum[], b: readonly DifficultyEnum[]) =>
  a.length === b.length && b.every((difficulty) => a.includes(difficulty))