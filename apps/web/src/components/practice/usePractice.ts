import { collapsePlays, fromAchievementInt, type PlateRecord, type Region } from '@gekichumai/maimai-domain'
import { useMemo } from 'react'
import toast from 'react-hot-toast'
import { useCompleteSongCatalog } from '@/catalog/CatalogContext'
import { buildDemoScores, isDemoScoresEnabled } from '@/fixtures/demoScores'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { useAppContext } from '@/models/context/useAppContext'
import { useActiveSave } from '@/models/scores/ActiveSaveContext'
import { requestedCloudSaveDemo } from '@/models/scores/CloudSaveDemoBoundary'
import {
  useHydrated,
  useIsScoreRepositoryOverridden,
  useScoreReadState,
  useScoreRepository,
} from '@/models/scores/useScoreRepository'
import { groupUserRecords } from '@/models/userRecords'
import { m } from '@/paraglide/messages'
import { persisted, usePersisted } from '@/utils/persisted'
import { addGoals, type PracticeGoal, practiceSchema, practiceSheet, type PracticeTarget } from './model'

const EMPTY: PracticeGoal[] = []
const makeStore = (key: string) => persisted(key, practiceSchema, EMPTY)
// Share the in-memory fallback across mounted controls when the browser refuses writes.
const stores = new Map<string, ReturnType<typeof makeStore>>()

type PracticeMode = 'live' | 'scores-demo' | 'cloud-demo'

/** A cloud demo loads asynchronously. Keep both saves hidden until the URL and repository agree. */
export function usePracticeMode(): PracticeMode | null {
  const hydrated = useHydrated()
  const overridden = useIsScoreRepositoryOverridden()
  if (!hydrated) return null
  const url = window.location.href
  if (overridden !== (requestedCloudSaveDemo(url) !== null)) return null
  if (isDemoScoresEnabled(url)) return 'scores-demo'
  return overridden ? 'cloud-demo' : 'live'
}

export function practiceStore(userId: string | null, saveId: string | null, region: Region, demo: boolean | 'cloud') {
  const key = 'practice-goals:v1:' + JSON.stringify([userId, saveId, region, demo])
  let store = stores.get(key)
  if (!store) {
    store = makeStore(key)
    stores.set(key, store)
  }
  return store
}

export function usePractice() {
  const locale = useLocale()
  const { region, hydrated } = useAppContext()
  const { decided, userId, saveId } = useActiveSave()
  const catalog = useCompleteSongCatalog()
  const repository = useScoreRepository()
  const { ready: scoresReady } = useScoreReadState()
  const mode = usePracticeMode()
  const ready = hydrated && decided && userId !== undefined && scoresReady && catalog !== null && mode !== null
  const demo = mode === 'scores-demo'
  const demoScores = useMemo(
    () => (demo && catalog ? groupUserRecords(buildDemoScores(catalog), catalog.getById) : null),
    [catalog, demo],
  )
  const store = practiceStore(userId ?? null, saveId, region, mode === 'cloud-demo' ? 'cloud' : demo)
  const [stored] = usePersisted(store)
  const goals = ready ? stored : EMPTY
  const record = (sheetId: string): PlateRecord | undefined => {
    if (!ready) return undefined
    if (demoScores) return demoScores.get(sheetId)?.best
    const saved = repository.get(sheetId)
    if (!saved) return undefined
    // The repository already keeps each field at its best. Retain the flags and use the canonical score.
    return collapsePlays([{ ...saved, achievementRate: fromAchievementInt(saved.achievement) }], null)
  }
  const score = (sheetId: string) => record(sheetId)?.achievementRate ?? null

  const commit = (next: PracticeGoal[], action: 'add' | 'remove') => {
    if (!store.set(next)) toast.error(m.practice_temporary({}, { locale }))
    captureAnalyticsEvent('practice_goal_changed', { action, goal_count: next.length })
  }

  const add = (targets: readonly PracticeTarget[]) => {
    if (!ready || !targets.length || !targets.every(({ sheetId }) => practiceSheet(catalog, region, sheetId)))
      return false
    const current = store.get()
    const next = addGoals(current, targets, score)
    if (!next) return false
    if (next.length !== current.length) commit(next, 'add')
    return true
  }

  const remove = (sheetId: string) => {
    if (!ready) return
    const current = store.get()
    const next = current.filter((goal) => goal.sheetId !== sheetId)
    if (next.length !== current.length) commit(next, 'remove')
  }

  return { goals, ready, add, remove, score, record, catalog, region }
}