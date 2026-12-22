import { DifficultyEnum, VersionEnum } from '@gekichumai/dxdata'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { getSongCatalog, toRatingEntries } from '@gekichumai/maimai-domain'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { m } from '@/paraglide/messages'
import { SheetSortFilter, type SheetSortFilterForm } from '../SheetSortFilter'
import { DEFAULT_SHEET_DIFFICULTIES, SHEET_DIFFICULTIES_STORAGE_KEY } from '../sheetDifficultyPreference'
import { autoSheetDifficultiesOf } from '../useAutoSheetDifficulties'

vi.mock('@hookform/devtools', () => ({
  DevTool: () => null,
}))

const { Basic, Advanced, Expert, Master, ReMaster } = DifficultyEnum

describe('the difficulties Auto shows a player', () => {
  const version = VersionEnum.CiRCLEPLUS
  const catalog = getSongCatalog(catalogSnapshot, version, 'jp')
  const rated = catalog.sheets.filter((sheet) => sheet.isRatingEligible && sheet.serverIds.includes('jp'))
  const scoresOn = (difficulty: DifficultyEnum, count: number) =>
    rated
      .filter((sheet) => sheet.difficulty === difficulty)
      .slice(0, count)
      .map((sheet) => ({ sheetId: sheet.id, achievementRate: 100.5 }))
  const autoFor = (plays: { sheetId: string; achievementRate: number }[]) =>
    autoSheetDifficultiesOf({ catalog, version, region: 'jp', entries: toRatingEntries(plays, catalog) })

  it('are Expert and above without scores', () => {
    expect(autoFor([])).toEqual([Expert, Master, ReMaster])
  })

  it('include Advanced for a player whose Best 50 holds Advanced charts', () => {
    expect(autoFor([...scoresOn(Advanced, 20), ...scoresOn(Expert, 10)])).toEqual([Advanced, Expert, Master, ReMaster])
  })

  it('leave out the Basic and Advanced scores that Master scores pushed out of the Best 50', () => {
    const everyMaster = scoresOn(Master, Number.POSITIVE_INFINITY)
    expect(autoFor([...scoresOn(Basic, 20), ...scoresOn(Advanced, 20), ...everyMaster])).toEqual([
      Expert,
      Master,
      ReMaster,
    ])
  })
})

describe('the difficulties of the chart list', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  )
  const renderFilter = (props: Partial<Parameters<typeof SheetSortFilter>[0]> = {}) => {
    const onChange = vi.fn<(form: SheetSortFilterForm) => void>()
    const view = render(<SheetSortFilter onChange={onChange} expanded {...props} />, { wrapper })
    return {
      view,
      shown: () => onChange.mock.lastCall![0].filters.difficulties,
      rerender: (next: Partial<Parameters<typeof SheetSortFilter>[0]>) =>
        view.rerender(<SheetSortFilter onChange={onChange} expanded {...props} {...next} />),
    }
  }
  const chip = (name: string) => screen.getByRole('button', { name })
  const press = (name: string) => fireEvent.keyDown(chip(name), { key: 'Enter' })
  const stored = () => window.localStorage.getItem(SHEET_DIFFICULTIES_STORAGE_KEY)

  it('start on Auto, which shows Expert and above', () => {
    const { shown } = renderFilter()

    expect(shown()).toEqual([Expert, Master, ReMaster])
    expect(chip('Auto').getAttribute('aria-pressed')).toBe('true')
    expect(chip('BASIC').getAttribute('aria-pressed')).toBe('false')
    expect(chip('MASTER').getAttribute('aria-pressed')).toBe('true')
    expect(stored()).toBeNull()
  })

  it('keep a difficulty picked by hand for the next visit, in localStorage', () => {
    const first = renderFilter()
    press('BASIC')

    expect(first.shown()).toEqual([Basic, Expert, Master, ReMaster])
    expect(chip('Auto').getAttribute('aria-pressed')).toBe('false')
    expect(JSON.parse(stored()!)).toEqual([Basic, Expert, Master, ReMaster])
    first.view.unmount()

    // A later visit: a new tab has no saved filters, only the stored difficulties
    window.sessionStorage.clear()
    const second = renderFilter()
    expect(second.shown()).toEqual([Basic, Expert, Master, ReMaster])
    expect(chip('BASIC').getAttribute('aria-pressed')).toBe('true')
  })

  it('go back to Auto with the Auto chip, which forgets the stored choice', () => {
    window.localStorage.setItem(SHEET_DIFFICULTIES_STORAGE_KEY, JSON.stringify([Master]))
    const { shown } = renderFilter()
    expect(shown()).toEqual([Master])

    fireEvent.click(chip('Auto'))

    expect(shown()).toEqual([Expert, Master, ReMaster])
    expect(chip('Auto').getAttribute('aria-pressed')).toBe('true')
    expect(stored()).toBeNull()
  })

  it('follow Auto as the scores change it, until a difficulty is picked by hand', () => {
    const { shown, rerender } = renderFilter({ autoDifficulties: DEFAULT_SHEET_DIFFICULTIES })
    rerender({ autoDifficulties: [Advanced, Expert, Master, ReMaster] })
    expect(shown()).toEqual([Advanced, Expert, Master, ReMaster])

    press('ADVANCED')
    expect(shown()).toEqual([Expert, Master, ReMaster])
    rerender({ autoDifficulties: [Basic, Advanced, Expert, Master, ReMaster] })
    expect(shown()).toEqual([Expert, Master, ReMaster])
  })

  it('count as a filter on the trigger only when they differ from what Auto shows', async () => {
    const { countActiveSortFilters, getDefaultSheetSortFilterForm } = await import('../SheetSortFilter')
    const form = getDefaultSheetSortFilterForm()
    const auto = [Advanced, Expert, Master, ReMaster]

    expect(countActiveSortFilters(form)).toBe(0)
    expect(countActiveSortFilters(form, auto)).toBe(1)
    expect(countActiveSortFilters({ ...form, filters: { ...form.filters, difficulties: auto } }, auto)).toBe(0)
  })

  describe('under a link preset', () => {
    it('are every difficulty when the link names none, and leave the stored choice alone', () => {
      window.localStorage.setItem(SHEET_DIFFICULTIES_STORAGE_KEY, JSON.stringify([Master]))
      const { shown } = renderFilter({ preset: { internalLevelValue: { min: 5, max: 6 } } })

      expect(shown()).toEqual([Basic, Advanced, Expert, Master, ReMaster])
      expect(chip('Auto').getAttribute('aria-pressed')).toBe('false')
      expect(JSON.parse(stored()!)).toEqual([Master])
    })

    it('are not captioned as remembered until the visitor picks one', () => {
      const remembered = m.sheet_filter_difficulty_chosenDescription({}, { locale: 'en' })
      renderFilter({ preset: { internalLevelValue: { min: 5, max: 6 } } })
      expect(screen.queryByText(remembered)).toBeNull()
      expect(screen.queryByText(m.sheet_filter_difficulty_autoDescription({}, { locale: 'en' }))).toBeNull()

      press('BASIC')
      expect(screen.getByText(remembered)).toBeTruthy()
    })

    it('are the ones the link names, whatever Auto shows later', () => {
      const { shown, rerender } = renderFilter({ preset: { difficulties: [Master] } })
      expect(shown()).toEqual([Master])

      rerender({ autoDifficulties: [Advanced, Expert, Master, ReMaster] })
      expect(shown()).toEqual([Master])
    })

    it('become the visitor’s own once changed by hand', () => {
      const { shown } = renderFilter({ preset: { difficulties: [Master] } })
      press('EXPERT')

      expect(shown()).toEqual([Expert, Master])
      expect(JSON.parse(stored()!)).toEqual([Expert, Master])
    })
  })
})