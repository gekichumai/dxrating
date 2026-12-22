import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { calculateRatingAward, type StoredPlay } from '@gekichumai/maimai-domain'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { setLoadedCatalogDocumentForTests } from '@/catalog/clientCatalog'
import { getMigrationCatalog } from '@/catalog/savedDataMigration'
import { practiceStore } from '@/components/practice/usePractice'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { AppContextProvider } from '@/models/context/AppContext'
import { ActiveSaveContext, useActiveSave, type ActiveSave } from '@/models/scores/ActiveSaveContext'
import { DemoCloudScoreRepository } from '@/models/scores/demoCloudSave'
import { LocalScoreRepository, readStoredEntries } from '@/models/scores/LocalScoreRepository'
import type { WebScoreRepository } from '@/models/scores/ScoreRepository'
import { ScoreRepositoryContext, ScoreRepositoryOverrideProvider } from '@/models/scores/useScoreRepository'
import { getFlattenedSheets } from '@/songs'
import { QuickScoreEntry } from '../QuickScoreEntry'

const catalog = getMigrationCatalog(catalogSnapshot)
const charts = getFlattenedSheets(catalog).filter((item) => item.isRatingEligible && item.serverIds.includes('jp'))
const chart = charts.find((item) => item.difficulty === 'master' && item.internalLevelValue === 13)!
const other = charts.find((item) => item.songId === chart.songId && item.difficulty === 'expert')!

function Entry({
  repository,
  sheet = chart,
  active,
}: {
  repository: WebScoreRepository
  sheet?: typeof chart
  active?: Partial<ActiveSave>
}) {
  const defaults = useActiveSave()
  return (
    <ActiveSaveContext.Provider value={{ ...defaults, ...active }}>
      <ScoreRepositoryContext.Provider value={repository}>
        <QuickScoreEntry sheet={sheet} />
      </ScoreRepositoryContext.Provider>
    </ActiveSaveContext.Provider>
  )
}

const input = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Achievement' })
const type = (value: string) => fireEvent.change(input(), { target: { value } })
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' })
const undo = () => screen.getByRole('button', { name: 'Undo' })

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
  setLoadedCatalogDocumentForTests(null)
  resetAnalyticsForTests()
})

describe('QuickScoreEntry', () => {
  it.each([null, 99.2])('pins the next rank of an improving draft, keeping the saved baseline of %s', (baseline) => {
    setLoadedCatalogDocumentForTests(catalogSnapshot)
    const entries = baseline === null ? [] : [{ sheetId: chart.id, achievementRate: baseline }]
    const repository = LocalScoreRepository.inMemory(entries)
    repository.setIdentityResolver((id) => catalog.getById(id)?.identity)
    render(
      <AppContextProvider>
        <Entry repository={repository} />
      </AppContextProvider>,
    )
    const pin = () => screen.getByRole('button', { name: /Play next/ })
    expect(pin().textContent).toContain(baseline === null ? '97%' : '99.5%')
    const saved = screen.getByRole('heading').textContent
    type('95')
    expect(pin().textContent).toContain(baseline === null ? '97%' : '99.5%')
    type('100.42')
    expect(pin().textContent).toContain('100.5%')
    expect(screen.getByRole('heading').textContent).toBe(saved)
    fireEvent.click(pin())
    expect(practiceStore(null, null, 'jp', false).get()).toEqual([{ sheetId: chart.id, target: 100.5, baseline }])
    expect(repository.entries()).toEqual(entries)
    expect(window.localStorage.getItem('chart-entry-experiment:v1')).toBeNull()
  })

  it('previews the actual next rank, saves once on request and undoes an addition', () => {
    const capture = vi.fn()
    attachAnalyticsClient({ capture, get_property: () => undefined } as unknown as AnalyticsClient)
    const repository = LocalScoreRepository.inMemory([])
    render(<Entry repository={repository} />)
    type('１００，４２００')
    expect(screen.getByText(String(calculateRatingAward(13, 100.42).ratingAwardValue))).toBeTruthy()
    expect(screen.getByText(/SSS\+ 100\.5% \(\+0\.0800%\)/)).toBeTruthy()
    expect(repository.entries()).toEqual([])
    fireEvent.click(save())
    expect(repository.entries()).toEqual([{ sheetId: chart.id, achievementRate: 100.42 }])
    expect(capture).toHaveBeenCalledWith(
      'rating_calculator_entry_saved',
      expect.objectContaining({
        action: 'added',
        source: 'chart',
        entry_count: 1,
        song_id: chart.songId,
        sheet_difficulty: chart.difficulty,
      }),
    )
    expect(input().value).toBe('')
    fireEvent.click(undo())
    expect(repository.entries()).toEqual([])
    expect(capture).toHaveBeenCalledWith('chart_score_undone', expect.objectContaining({ action: 'added' }))
  })

  it('accepts exact endpoints, rejecting partial parses, overprecision and values outside 0–101', () => {
    render(<Entry repository={LocalScoreRepository.inMemory([])} />)
    for (const text of ['0', '101.0000%', '99.9999', '100,5']) {
      type(text)
      expect(save().disabled).toBe(false)
    }
    for (const text of ['', '1e2', '-1', '98junk', '101.0001', '7.00001']) {
      type(text)
      expect(save().disabled).toBe(true)
    }
  })

  it('compares every duplicate and leaves the original local fields and later rows intact', () => {
    const original: StoredPlay[] = [
      {
        sheetId: chart.id,
        achievementRate: 97,
        comboFlag: 'fc',
        syncFlag: 'fsd',
        dxScore: 1482,
        source: { provider: 'diving-fish', best50Bucket: 'b35' },
        identity: chart.identity,
      },
      { sheetId: chart.id, achievementRate: 100.1234 },
      { sheetId: other.id, achievementRate: 99 },
    ]
    const repository = LocalScoreRepository.inMemory(original)
    expect(renderToString(<Entry repository={repository} />)).not.toContain('100.1234')
    render(<Entry repository={repository} />)
    expect(screen.getByText('100.1234%')).toBeTruthy()
    type('99')
    expect(save().disabled).toBe(true)
    type('100.1234')
    expect(save().disabled).toBe(true)
    type('100.1235')
    fireEvent.click(save())
    expect(repository.entries()).toEqual([{ ...original[0], achievementRate: 100.1235 }, ...original.slice(1)])
    fireEvent.click(undo())
    expect(repository.entries()).toEqual(original)
  })

  it('drops a stale undo after a later edit and resets drafts on a chart or account switch', () => {
    const repository = LocalScoreRepository.inMemory([])
    const { rerender } = render(<Entry repository={repository} />)
    type('97')
    fireEvent.click(save())
    act(() => repository.setManual({ sheetId: chart.id, achievementRate: 99 }, 'typed'))
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    type('99.9')
    rerender(<Entry repository={repository} sheet={other} />)
    expect(input().value).toBe('')
    type('100.4')
    rerender(<Entry repository={repository} sheet={other} active={{ decided: false, userId: 'next-user' }} />)
    expect(input().disabled).toBe(true)
    rerender(<Entry repository={repository} sheet={other} active={{ decided: true, userId: 'next-user' }} />)
    expect(input().value).toBe('')
    expect(repository.entries()).toEqual([{ sheetId: chart.id, achievementRate: 99 }])
  })

  it('requires acknowledgement before a cloud edit and never restores verified status from the browser', () => {
    const repository = new DemoCloudScoreRepository(catalog)
    const sheet = charts.find((item) => repository.get(item.id)?.provenance?.verification === 'verified')!
    const before = repository.get(sheet.id)!
    render(<Entry repository={repository} sheet={sheet} />)
    type('100.9')
    expect(save().disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(save())
    expect(repository.get(sheet.id)).toMatchObject({
      achievementRate: 100.9,
      comboFlag: before.comboFlag,
      syncFlag: before.syncFlag,
      provenance: { verification: 'user_edited' },
    })
    fireEvent.click(undo())
    expect(repository.get(sheet.id)?.achievementRate).toBe(before.achievementRate)
    expect(repository.get(sheet.id)?.provenance?.verification).not.toBe('verified')
  })

  it('stops a stale edit, refreshes from the other tab and keeps its new high score', () => {
    const repository = new LocalScoreRepository(window.localStorage)
    const second = new LocalScoreRepository(window.localStorage)
    render(<Entry repository={repository} />)
    type('98')
    second.setManual({ sheetId: chart.id, achievementRate: 99.25 }, 'typed')
    fireEvent.click(save())
    expect(screen.getByText(/saved scores changed/)).toBeTruthy()
    expect(screen.getByText('99.2500%')).toBeTruthy()
    expect(save().disabled).toBe(true)
    expect(readStoredEntries(window.localStorage)).toEqual(second.entries())
    type('100')
    fireEvent.click(save())
    expect(readStoredEntries(window.localStorage)).toEqual([{ sheetId: chart.id, achievementRate: 100 }])
  })

  it('does not delete other scores imported in another tab when undoing an addition', () => {
    const repository = new LocalScoreRepository(window.localStorage)
    render(<Entry repository={repository} />)
    type('98')
    fireEvent.click(save())
    const second = new LocalScoreRepository(window.localStorage)
    second.setManual({ sheetId: other.id, achievementRate: 100.5 }, 'typed')
    fireEvent.click(undo())
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(readStoredEntries(window.localStorage)).toEqual(second.entries())
    expect(repository.entries()).toEqual(second.entries())
  })

  it('warns about a refused write, retaining changes in memory until the browser can persist again', () => {
    const storage: Storage = {
      getItem: (key) => window.localStorage.getItem(key),
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: vi.fn(),
      clear: vi.fn(),
      key: () => null,
      length: 0,
    }
    const repository = new LocalScoreRepository(storage)
    render(<Entry repository={repository} />)
    type('98')
    fireEvent.click(save())
    expect(screen.getByText(/browser could not save/)).toBeTruthy()
    expect(screen.queryByText('Saved')).toBeNull()
    expect(repository.entries()).toEqual([{ sheetId: chart.id, achievementRate: 98 }])
    expect(readStoredEntries(storage)).toEqual([])
    storage.setItem = (key, value) => window.localStorage.setItem(key, value)
    type('99')
    fireEvent.click(save())
    expect(screen.getByText('Saved')).toBeTruthy()
    expect(readStoredEntries(storage)).toEqual([{ sheetId: chart.id, achievementRate: 99 }])
  })

  it('waits for the cloud demo override and keeps its edits and goals separate from live ones', () => {
    setLoadedCatalogDocumentForTests(catalogSnapshot)
    window.history.replaceState(null, '', '/?demoCloudSave=1')
    const live = LocalScoreRepository.inMemory([{ sheetId: chart.id, achievementRate: 99.25 }])
    const goals = [{ sheetId: chart.id, target: 100, baseline: 99.25 }]
    practiceStore(null, null, 'jp', false).set(goals)
    const view = (demo: WebScoreRepository | null) => (
      <AppContextProvider>
        <ScoreRepositoryContext.Provider value={live}>
          <ScoreRepositoryOverrideProvider repository={demo}>
            <QuickScoreEntry sheet={chart} />
          </ScoreRepositoryOverrideProvider>
        </ScoreRepositoryContext.Provider>
      </AppContextProvider>
    )
    const { rerender } = render(view(null))
    expect(input().disabled).toBe(true)
    expect(screen.queryByText('99.2500%')).toBeNull()
    const fixture = LocalScoreRepository.inMemory([])
    fixture.setIdentityResolver((id) => catalog.getById(id)?.identity)
    rerender(view(fixture))
    type('97')
    fireEvent.click(save())
    fireEvent.click(screen.getByRole('button', { name: /Play next/ }))
    expect(practiceStore(null, null, 'jp', 'cloud').get()).toEqual([{ sheetId: chart.id, target: 98, baseline: 97 }])
    expect(practiceStore(null, null, 'jp', false).get()).toEqual(goals)
    expect(live.entries()).toEqual([{ sheetId: chart.id, achievementRate: 99.25 }])
    type('101')
    window.history.replaceState(null, '', '/')
    rerender(view(null))
    expect(input().value).toBe('')
    expect(screen.getByText('99.2500%')).toBeTruthy()
  })

  it('skips charts that cannot count in the selected region', () => {
    const repository = LocalScoreRepository.inMemory([])
    const { rerender } = render(<Entry repository={repository} sheet={{ ...chart, serverIds: [] }} />)
    expect(screen.queryByRole('textbox')).toBeNull()
    rerender(<Entry repository={repository} sheet={{ ...chart, isRatingEligible: false }} />)
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})

describe('optional chart entry experiment', () => {
  const key = 'chart-entry-experiment:v1'
  const view = (sheet = chart, decided = true) => (
    <StrictMode>
      <AppContextProvider>
        <Entry repository={LocalScoreRepository.inMemory([])} sheet={sheet} active={{ decided }} />
      </AppContextProvider>
    </StrictMode>
  )

  it.each([
    { draw: 0.49, variant: 'control' },
    { draw: 0.5, variant: 'entry' },
  ])('assigns $variant only on an eligible view and exposes once before display', ({ draw, variant }) => {
    vi.stubEnv('VITE_CHART_ENTRY_EXPERIMENT', '1')
    const capture = vi.fn(() => screen.queryByRole('textbox') === null)
    attachAnalyticsClient({ capture } as unknown as AnalyticsClient)
    const random = vi.spyOn(Math, 'random').mockReturnValue(draw)
    expect(renderToString(view())).not.toContain('chart-score-achievement')
    const { rerender } = render(view({ ...chart, serverIds: [] }))
    rerender(view(chart, false))
    expect(capture).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(key)).toBeNull()
    rerender(view())
    expect(window.localStorage.getItem(key)).toBe(variant)
    expect(capture).toHaveBeenCalledWith('chart_entry_exposed', { variant })
    expect(capture).toHaveReturnedWith(true)
    expect(!!screen.queryByRole('textbox')).toBe(variant === 'entry')
    rerender(view())
    expect(capture).toHaveBeenCalledTimes(1)
    random.mockReturnValue(draw < 0.5 ? 0.75 : 0.25)
    rerender(view(other))
    expect(capture).toHaveBeenCalledTimes(2)
    expect(capture).toHaveBeenLastCalledWith('chart_entry_exposed', { variant })
    expect(!!screen.queryByRole('textbox')).toBe(variant === 'entry')
  })

  it('never assigns or measures a demo', () => {
    vi.stubEnv('VITE_CHART_ENTRY_EXPERIMENT', '1')
    const capture = vi.fn()
    attachAnalyticsClient({ capture } as unknown as AnalyticsClient)
    window.history.replaceState(null, '', '/?demoScores=1')
    render(view())
    expect(input().disabled).toBe(true)
    expect(capture).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(key)).toBeNull()
  })

  it('leaves the form available outside the experiment when assignments cannot persist', () => {
    vi.stubEnv('VITE_CHART_ENTRY_EXPERIMENT', '1')
    const capture = vi.fn()
    attachAnalyticsClient({ capture } as unknown as AnalyticsClient)
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    render(view())
    expect(input().disabled).toBe(false)
    expect(capture).not.toHaveBeenCalled()
  })
})