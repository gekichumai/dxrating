import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import type { PlateKind } from '@gekichumai/maimai-domain'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vite-plus/test'
import { setLoadedCatalogDocumentForTests } from '@/catalog/clientCatalog'
import { getMigrationCatalog } from '@/catalog/savedDataMigration'
import { practiceStore, usePractice } from '@/components/practice/usePractice'
import { AppContextProvider } from '@/models/context/AppContext'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import { ScoreRepositoryContext } from '@/models/scores/useScoreRepository'
import { PlateDifficulties } from '../PlateDifficulties'
import { buildPlatePageData } from '../plateData'

const chart = buildPlatePageData(catalogSnapshot, 'jp', 'akatsuki-sho')!.charts[0]!
const expert = chart.sheets.find((sheet) => sheet.difficulty === 'expert')!

function PlateRow({ kind, done = false }: { kind: PlateKind; done?: boolean }) {
  const practice = usePractice()
  return (
    <PlateDifficulties
      kind={kind}
      sheets={chart.sheets}
      met={new Map([[expert.id, done]])}
      practice={practice.ready ? practice : null}
    />
  )
}

beforeEach(() => setLoadedCatalogDocumentForTests(catalogSnapshot))

afterEach(() => {
  cleanup()
  practiceStore(null, null, 'jp', false).remove()
  setLoadedCatalogDocumentForTests(null)
})

it.each([
  { kind: 'sho', target: 100, label: '100%' },
  { kind: 'hasha', target: 80, label: '80%' },
  { kind: 'kiwami', target: 'kiwami', label: 'FULL COMBO' },
  { kind: 'shin', target: 'shin', label: 'ALL PERFECT' },
  { kind: 'maimai', target: 'maimai', label: 'FULL SYNC DX' },
] as const)('displays and pins the $kind condition on the selected difficulty only', ({ kind, target, label }) => {
  render(
    <AppContextProvider>
      <PlateRow kind={kind} />
    </AppContextProvider>,
  )
  const goals = practiceStore(null, null, 'jp', false)
  fireEvent.click(screen.getByRole('button', { name: /^EXPERT / }))
  expect(goals.get()).toEqual([])
  const pin = screen.getByRole('button', { name: /^Play next/ })
  expect(pin.textContent).toContain(label)
  fireEvent.click(pin)
  expect(goals.get()).toEqual([{ sheetId: expert.id, target, baseline: null }])
  fireEvent.click(screen.getByRole('button', { name: /^MASTER / }))
  expect(screen.getByRole('button', { name: /^EXPERT / }).getAttribute('aria-expanded')).toBe('false')
  expect(goals.get().map((goal) => goal.sheetId)).toEqual([expert.id])
})

it('offers the next rank only on difficulties that already meet the plate condition', () => {
  const catalog = getMigrationCatalog(catalogSnapshot)
  const repository = LocalScoreRepository.inMemory([{ sheetId: expert.id, achievementRate: 100.42 }])
  repository.setIdentityResolver((id) => catalog.getById(id)?.identity)
  render(
    <AppContextProvider>
      <ScoreRepositoryContext.Provider value={repository}>
        <PlateRow kind="sho" done />
      </ScoreRepositoryContext.Provider>
    </AppContextProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /^EXPERT / }))
  const pin = screen.getByRole('button', { name: /^Play next/ })
  expect(pin.textContent).toContain('100.5%')
  fireEvent.click(pin)
  expect(practiceStore(null, null, 'jp', false).get()).toEqual([
    { sheetId: expert.id, target: 100.5, baseline: 100.42 },
  ])
  fireEvent.click(screen.getByRole('button', { name: /^MASTER / }))
  expect(screen.getByRole('button', { name: /^Play next/ }).textContent).toContain('100%')
})