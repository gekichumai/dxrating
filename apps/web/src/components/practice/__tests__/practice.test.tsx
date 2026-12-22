import { VersionEnum } from '@gekichumai/dxdata'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { collapsePlays, getSongCatalog } from '@gekichumai/maimai-domain'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { setLoadedCatalogDocumentForTests } from '@/catalog/clientCatalog'
import { buildDemoScores } from '@/fixtures/demoScores'
import { AppContextProvider } from '@/models/context/AppContext'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import { ScoreRepositoryContext } from '@/models/scores/useScoreRepository'
import { addGoals, goalProgress, nextPracticeTarget, platePracticeTarget, practiceSheet } from '../model'
import { PracticeButton } from '../PracticeButton'
import { practiceStore, usePractice } from '../usePractice'

const catalog = getSongCatalog(catalogSnapshot, VersionEnum.MAGiCAL, 'jp')
const [first, second, third, fourth] = catalog.sheets.filter(
  (sheet) => sheet.difficulty === 'master' && practiceSheet(catalog, 'jp', sheet.id),
)
const target = { sheetId: first!.id, target: 100.5 }

describe('planning the next visit', () => {
  beforeEach(() => setLoadedCatalogDocumentForTests(catalogSnapshot))
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
    setLoadedCatalogDocumentForTests(null)
  })

  it('selects a rank, skipping intermediate coefficient boundaries', () => {
    expect(nextPracticeTarget(null)).toBe(97)
    expect(nextPracticeTarget(78)).toBe(80)
    expect(nextPracticeTarget(99.5)).toBe(100)
    expect(nextPracticeTarget(100.42)).toBe(100.5)
    expect(nextPracticeTarget(100.5)).toBe(101)
  })

  it.each([
    ['sho', 100],
    ['hasha', 80],
  ] as const)('keeps the exact achievement required for %s', (kind, required) => {
    const pin = { sheetId: first!.id, target: platePracticeTarget(kind) }
    const goal = { sheetId: first!.id, baseline: null, target: required }
    expect(addGoals([], [pin], () => null)).toEqual([goal])
    expect(goalProgress(goal, required - 0.0001).reached).toBe(false)
    expect(goalProgress(goal, required).reached).toBe(true)
  })

  it.each([
    ['kiwami', 'fc', null],
    ['shin', 'ap', null],
    ['maimai', null, 'fsd'],
  ] as const)('requires the saved flag for %s even with a high achievement', (kind, comboFlag, syncFlag) => {
    const pin = { sheetId: first!.id, target: platePracticeTarget(kind) }
    const goal = { sheetId: first!.id, baseline: 100.4, target: kind }
    expect(addGoals([], [pin], () => 100.4)).toEqual([goal])
    const score = { achievementRate: 100.5, best50Bucket: null }
    expect(goalProgress(goal, 100.5).reached).toBe(false)
    expect(goalProgress(goal, 100.5, collapsePlays([score], null)).reached).toBe(false)
    const flagged = collapsePlays([{ ...score, comboFlag, syncFlag }], null)
    expect(goalProgress(goal, 100.5, flagged).reached).toBe(true)
  })

  it('uses the demo flags and achievement together', () => {
    window.history.replaceState(null, '', '/?demoScores=1')
    const demo = buildDemoScores(catalog).find(({ syncFlag }) => syncFlag === 'fsd')!
    const { result } = renderHook(() => usePractice(), { wrapper: AppContextProvider })
    expect(result.current.score(demo.sheetId)).toBe(demo.achievementRate)
    expect(result.current.record(demo.sheetId)?.syncFlag).toBe('fsd')
  })

  it('retains existing baselines when copying a list and refuses a partial fourth addition', () => {
    const existing = [{ ...target, baseline: 99 }]
    const combined = addGoals(
      existing,
      [
        { sheetId: first!.id, target: 97 },
        { sheetId: second!.id, target: 99 },
        { sheetId: third!.id, target: 100 },
      ],
      () => 98,
    )
    expect(combined).toEqual([
      ...existing,
      { sheetId: second!.id, target: 99, baseline: 98 },
      { sheetId: third!.id, target: 100, baseline: 98 },
    ])
    expect(addGoals(combined!, [{ sheetId: fourth!.id, target: 97 }], () => null)).toBeNull()
    expect(addGoals(existing, [{ sheetId: second!.id, target: 103 }], () => null)).toBeNull()
    expect(existing).toHaveLength(1)
  })

  it('distinguishes the first saved score from an improvement over a known baseline', () => {
    const goal = { ...target, baseline: null }
    expect(goalProgress(goal, null)).toEqual({ reached: false, improvement: null })
    expect(goalProgress(goal, 100.5)).toEqual({ reached: true, improvement: null })
    expect(goalProgress({ ...goal, baseline: 99 }, 100)).toEqual({ reached: false, improvement: 1 })
    expect(goalProgress({ ...goal, baseline: 99 }, 98)).toEqual({ reached: false, improvement: null })
  })

  it('hides unknown charts and charts outside the selected region or version', () => {
    const historical = getSongCatalog(catalogSnapshot, VersionEnum.PRiSM, 'jp')
    const newer = catalog.sheets.find(
      (sheet) => sheet.version === VersionEnum.MAGiCAL && sheet.serverIds.includes('jp'),
    )!
    const unavailable = catalog.sheets.find((sheet) => !sheet.serverIds.includes('cn') && sheet.isRatingEligible)!
    expect(practiceSheet(historical, 'jp', newer.id)).toBeNull()
    expect(practiceSheet(catalog, 'cn', unavailable.id)).toBeNull()
    expect(practiceSheet(catalog, 'jp', 'dsht_unknown')).toBeNull()
    expect(practiceSheet(catalog, 'jp', first!.id)).toBe(first)
  })

  it('keeps goals separate by account, save, region and demo mode', () => {
    const store = practiceStore('a', 'one', 'jp', false)
    store.set([{ ...target, baseline: null }])
    expect(practiceStore('a', 'one', 'jp', false).get()).toHaveLength(1)
    expect(practiceStore('b', 'one', 'jp', false).get()).toEqual([])
    expect(practiceStore('a', 'two', 'jp', false).get()).toEqual([])
    expect(practiceStore('a', 'one', 'intl', false).get()).toEqual([])
    expect(practiceStore('a', 'one', 'jp', true).get()).toEqual([])
    expect(practiceStore(null, null, 'jp', false).get()).toEqual([])
  })

  it('reads another mounted control, keeps the baseline across visits and follows the next import', async () => {
    const repository = LocalScoreRepository.inMemory([{ sheetId: first!.id, achievementRate: 100.42 }])
    repository.setIdentityResolver((id) => catalog.getById(id)?.identity)
    const wrapper = ({ children }: PropsWithChildren) => (
      <AppContextProvider>
        <ScoreRepositoryContext.Provider value={repository}>{children}</ScoreRepositoryContext.Provider>
      </AppContextProvider>
    )
    const button = <PracticeButton sheet={first!} />
    const view = render(button, { wrapper })
    const plan = renderHook(() => usePractice(), { wrapper })
    fireEvent.click(screen.getByRole('button', { name: /Play next/ }))
    expect(plan.result.current.goals).toEqual([{ ...target, baseline: 100.42 }])
    view.unmount()
    plan.unmount()

    expect(renderToString(<AppContextProvider>{button}</AppContextProvider>)).toBe('')
    const { result } = renderHook(() => usePractice(), { wrapper })
    const goal = result.current.goals[0]!
    expect(goal).toEqual({ ...target, baseline: 100.42 })
    expect(goalProgress(goal, result.current.score(first!.id))).toEqual({ reached: false, improvement: null })
    await act(async () => {
      await repository.applyImport([{ sheetId: first!.id, achievementRate: 100.49999, comboFlag: 'fcp' }], {
        source: 'maimai-net',
        mode: 'merge',
      })
    })
    expect(result.current.score(first!.id)).toBe(100.5)
    const record = result.current.record(first!.id)
    expect(goalProgress({ ...goal, target: 'kiwami' }, 100.5, record).reached).toBe(true)
    expect(goalProgress({ ...goal, target: 'shin' }, 100.5, record).reached).toBe(false)
    const progress = goalProgress(goal, result.current.score(first!.id))
    expect(progress.reached).toBe(true)
    expect(progress.improvement).toBeCloseTo(0.08)
    act(() => repository.clear())
    expect(result.current.record(first!.id)).toBeUndefined()
    expect(goalProgress(goal, result.current.score(first!.id))).toEqual({ reached: false, improvement: null })
    act(() => result.current.remove(first!.id))
    expect(result.current.goals).toEqual([])
  })
})