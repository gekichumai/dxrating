import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { setLoadedCatalogDocumentForTests } from '@/catalog/clientCatalog'
import { practiceStore, usePractice } from '@/components/practice/usePractice'
import { AppContextProvider } from '@/models/context/AppContext'
import { PlateDifficulties } from '../PlateDifficulties'
import { buildPlatePageData } from '../plateData'

const chart = buildPlatePageData(catalogSnapshot, 'jp', 'akatsuki-sho')!.charts[0]!

function PlateRow() {
  const practice = usePractice()
  return <PlateDifficulties sheets={chart.sheets} met={new Map()} practice={practice.ready ? practice : null} />
}

afterEach(() => {
  cleanup()
  practiceStore(null, null, 'jp', false).remove()
  setLoadedCatalogDocumentForTests(null)
})

it('pins only the difficulty selected on the plate and leaves it pinned when another badge opens', () => {
  setLoadedCatalogDocumentForTests(catalogSnapshot)
  render(
    <AppContextProvider>
      <PlateRow />
    </AppContextProvider>,
  )
  const goals = practiceStore(null, null, 'jp', false)
  fireEvent.click(screen.getByRole('button', { name: /^EXPERT / }))
  expect(goals.get()).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: /^Play next/ }))
  const expert = chart.sheets.find((sheet) => sheet.difficulty === 'expert')!
  expect(goals.get().map((goal) => goal.sheetId)).toEqual([expert.id])
  fireEvent.click(screen.getByRole('button', { name: /^MASTER / }))
  expect(screen.getByRole('button', { name: /^EXPERT / }).getAttribute('aria-expanded')).toBe('false')
  expect(goals.get().map((goal) => goal.sheetId)).toEqual([expert.id])
})