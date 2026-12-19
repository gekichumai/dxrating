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

/**
 * The difficulties "Auto" shows a player: Expert and above, plus each lower difficulty that counts toward their
 * rating (a chart of it is in their Best 50). A beginner whose rating comes from Advanced charts gets Advanced too;
 * a player who has moved past it does not, even with old Advanced scores in their save.
 */
export const autoSheetDifficulties = (best50Difficulties: Iterable<string>): DifficultyEnum[] =>
  inGameOrder([...DEFAULT_SHEET_DIFFICULTIES, ...best50Difficulties])

export const SHEET_DIFFICULTIES_STORAGE_KEY = 'sheet-list-difficulties'

// The difficulties the visitor picked by hand, kept in this browser; nothing stored means "Auto"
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