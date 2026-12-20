import {
  createChartPuzzle,
  createChartPuzzlePoolLoader,
  type ChartPuzzle,
  type ChartPuzzlePoolSettings,
  type LoadedChartPuzzlePool,
} from './service'

interface RuntimeState {
  readonly secret: string
  readonly settingsKey: string
  readonly puzzle: ChartPuzzle
  readonly loadPool: () => Promise<LoadedChartPuzzlePool>
}

let current: RuntimeState | undefined

/**
 * Process-scoped holder shared by oRPC handlers (`router.ts`) and the direct PNG image route (`app.ts`) so both
 * share pinned daily answers, the bounded LRU image cache, and the lazily decrypted pool.
 */
export function getChartPuzzleRuntime(secret: string, poolSettings: ChartPuzzlePoolSettings): RuntimeState {
  const settingsKey = `${poolSettings.poolKey ?? ''}|${poolSettings.poolUrl}|${poolSettings.poolFile ?? ''}`
  if (current?.secret === secret && current.settingsKey === settingsKey) {
    return current
  }
  const loader = createChartPuzzlePoolLoader(poolSettings)
  current = {
    secret,
    settingsKey,
    puzzle: createChartPuzzle(secret),
    loadPool: loader.load,
  }
  return current
}