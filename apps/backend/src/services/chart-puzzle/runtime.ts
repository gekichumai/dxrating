import { createDailyPuzzle, dailyPuzzleKey } from '../daily-puzzle'
import {
  createChartPuzzle,
  createChartPuzzlePoolLoader,
  type ChartPuzzle,
  type ChartPuzzlePoolSettings,
  type LoadedChartPuzzlePool,
} from './service'

interface DailyPuzzleHolder {
  readonly secret: string
  readonly puzzle: ReturnType<typeof createDailyPuzzle>
}

interface RuntimeState {
  readonly secret: string
  readonly poolSettings: ChartPuzzlePoolSettings
  readonly puzzle: ChartPuzzle
  readonly loadPool: () => Promise<LoadedChartPuzzlePool>
}

let dailyHolder: DailyPuzzleHolder | undefined
let current: RuntimeState | undefined

/**
 * Shared process-scoped daily song puzzle instance so both `/daily-puzzle/guess` and `/chart-puzzle/*` consult the
 * exact same pinned song-puzzle answer for same-day collision avoidance.
 */
export function getDailyPuzzle(secret: string): ReturnType<typeof createDailyPuzzle> {
  if (dailyHolder?.secret !== secret) {
    dailyHolder = { secret, puzzle: createDailyPuzzle(dailyPuzzleKey(secret)) }
  }
  return dailyHolder.puzzle
}

const samePoolSettings = (a: ChartPuzzlePoolSettings, b: ChartPuzzlePoolSettings) =>
  a.poolKey === b.poolKey && a.poolUrl === b.poolUrl && a.poolFile === b.poolFile

/**
 * Process-scoped holder shared by oRPC handlers (`router.ts`) and the direct PNG image route (`app.ts`) so both
 * share pinned daily answers, the bounded LRU image cache, and the lazily decrypted pool.
 */
export function getChartPuzzleRuntime(secret: string, poolSettings: ChartPuzzlePoolSettings): RuntimeState {
  if (current?.secret === secret && samePoolSettings(current.poolSettings, poolSettings)) {
    return current
  }
  const songPuzzle = getDailyPuzzle(secret)
  const loader = createChartPuzzlePoolLoader(poolSettings)
  current = {
    secret,
    poolSettings: { ...poolSettings },
    puzzle: createChartPuzzle(secret, undefined, (catalog, puzzleNumber) => songPuzzle.answerOf(catalog, puzzleNumber)),
    loadPool: loader.load,
  }
  return current
}