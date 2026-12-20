import { DifficultyEnum, VersionEnum } from '@gekichumai/dxdata'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { getSongCatalog, toRatingEntries } from '@gekichumai/maimai-domain'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { m } from '@/paraglide/messages'
import { SheetSortFilter, type SheetSortFilterForm } from '../SheetSortFilter'
import {
  type AutoSheetFilters,
  autoSheetFilters,
  DEFAULT_AUTO_SHEET_FILTERS,
  SHEET_DIFFICULTIES_STORAGE_KEY,
} from '../sheetDifficultyPreference'
import { autoSheetFiltersOf } from '../useAutoSheetFilters'

vi.mock('@hookform/devtools', () => ({
  DevTool: () => null,
}))

const { Basic, Advanced, Expert, Master, ReMaster } = DifficultyEnum

describe('what Auto shows a player', () => {
  const version = VersionEnum.CiRCLEPLUS
  const catalog = getSongCatalog(catalogSnapshot, version, 'jp')
  const rated = catalog.sheets.filter((sheet) => sheet.isRatingEligible && sheet.serverIds.includes('jp'))
  const scoresOn = (difficulty: DifficultyEnum, count: number) =>
    rated
      .filter((sheet) => sheet.difficulty === difficulty)
      .slice(0, count)
      .map((sheet) => ({ sheetId: sheet.id, achievementRate: 100.5 }))
  const autoFor = (plays: { sheetId: string; achievementRate: number }[]) =>
    autoSheetFiltersOf({ catalog, version, region: 'jp', entries: toRatingEntries(plays, catalog) })

  it('is Expert and above at every level without scores', () => {
    expect(autoFor([])).toEqual({ difficulties: [Expert, Master, ReMaster] })
  })

  it('starts at Advanced for a player whose Best 50 holds Advanced charts', () => {
    expect(autoFor([...scoresOn(Advanced, 20), ...scoresOn(Expert, 10)]).difficulties).toEqual([
      Advanced,
      Expert,
      Master,
      ReMaster,
    ])
  })

  it('is Master and above around level 14 for a player whose Best 50 is all high Master charts', () => {
    // Every Master chart cleared, with the Basic to Expert scores of the way there still in the save
    const auto = autoFor([
      ...scoresOn(Basic, 20),
      ...scoresOn(Advanced, 20),
      ...scoresOn(Expert, 40),
      ...scoresOn(Master, Number.POSITIVE_INFINITY),
    ])

    expect(auto.difficulties).toEqual([Master, ReMaster])
    expect(auto.internalLevelValue!.min).toBeGreaterThanOrEqual(13)
    expect(auto.internalLevelValue!.max).toBe(15)
  })

  it('spans the Best 50 from its easiest chart to half a level past its hardest', () => {
    const best50 = [13.7, 13.9, 14.0, 14.2, 14.4].flatMap((internalLevelValue) =>
      Array.from({ length: 10 }, () => ({ difficulty: Master, internalLevelValue })),
    )

    expect(autoSheetFilters(best50).internalLevelValue).toEqual({ min: 13.7, max: 14.9 })
  })

  it('is not dragged down by a stray low chart among the easiest tenth of the Best 50', () => {
    const best50 = [
      { difficulty: Expert, internalLevelValue: 11.2 },
      ...Array.from({ length: 49 }, () => ({ difficulty: Master, internalLevelValue: 14 })),
    ]

    expect(autoSheetFilters(best50)).toEqual({
      difficulties: [Master, ReMaster],
      internalLevelValue: { min: 14, max: 14.5 },
    })
  })
})

describe('the difficulties and levels of the chart list', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  const AROUND_14: AutoSheetFilters = { difficulties: [Master, ReMaster], internalLevelValue: { min: 13.4, max: 15 } }
  const EVERY_LEVEL = { min: 1, max: 15 }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  )
  const renderFilter = (props: Partial<Parameters<typeof SheetSortFilter>[0]> = {}) => {
    const onChange = vi.fn<(form: SheetSortFilterForm) => void>()
    const view = render(<SheetSortFilter onChange={onChange} expanded {...props} />, { wrapper })
    return {
      view,
      shown: () => onChange.mock.lastCall![0].filters.difficulties,
      levels: () => onChange.mock.lastCall![0].filters.internalLevelValue,
      rerender: (next: Partial<Parameters<typeof SheetSortFilter>[0]>) =>
        view.rerender(<SheetSortFilter onChange={onChange} expanded {...props} {...next} />),
    }
  }
  const chip = (name: string) => screen.getByRole('button', { name })
  const press = (name: string) => fireEvent.keyDown(chip(name), { key: 'Enter' })
  const enterLevel = (label: 'Min' | 'Max', value: string) => {
    const field = screen.getByLabelText(label)
    fireEvent.change(field, { target: { value } })
    fireEvent.blur(field)
  }
  const stored = () => window.localStorage.getItem(SHEET_DIFFICULTIES_STORAGE_KEY)
  const savedForTheTab = () =>
    JSON.parse(window.sessionStorage.getItem('dxrating-sheet-sort-filter')!).payload
      .filters as SheetSortFilterForm['filters']
  const setByAuto = m.sheet_filter_internalLevelValue_autoDescription({}, { locale: 'en' })

  it('start on Auto, which without scores shows Expert and above at every level', () => {
    const { shown, levels } = renderFilter()

    expect(shown()).toEqual([Expert, Master, ReMaster])
    expect(levels()).toEqual(EVERY_LEVEL)
    expect(chip('Auto').getAttribute('aria-pressed')).toBe('true')
    expect(chip('BASIC').getAttribute('aria-pressed')).toBe('false')
    expect(chip('MASTER').getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText(setByAuto)).toBeNull()
    expect(stored()).toBeNull()
  })

  it('move to the difficulties and levels of the Best 50 once Auto has scores, and say Auto set the levels', () => {
    const { shown, levels, rerender } = renderFilter({ autoFilters: DEFAULT_AUTO_SHEET_FILTERS })
    rerender({ autoFilters: AROUND_14 })

    expect(shown()).toEqual([Master, ReMaster])
    expect(levels()).toEqual({ min: 13.4, max: 15 })
    expect(chip('EXPERT').getAttribute('aria-pressed')).toBe('false')
    expect((screen.getByLabelText('Min') as HTMLInputElement).value).toBe('13.4')
    expect(screen.getByText(setByAuto)).toBeTruthy()
    expect(chip('Auto').getAttribute('aria-pressed')).toBe('true')
  })

  it("do not save Auto's level range as the tab's own filter", () => {
    const { levels, rerender } = renderFilter({ autoFilters: DEFAULT_AUTO_SHEET_FILTERS })
    rerender({ autoFilters: AROUND_14 })

    expect(levels()).toEqual({ min: 13.4, max: 15 })
    expect(savedForTheTab().internalLevelValue).toEqual(EVERY_LEVEL)
  })

  it('go back to every level when the scores Auto followed are gone', () => {
    const { shown, levels, rerender } = renderFilter({ autoFilters: DEFAULT_AUTO_SHEET_FILTERS })
    rerender({ autoFilters: AROUND_14 })
    rerender({ autoFilters: DEFAULT_AUTO_SHEET_FILTERS })

    expect(shown()).toEqual([Expert, Master, ReMaster])
    expect(levels()).toEqual(EVERY_LEVEL)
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

  it('stop following Auto once a difficulty is picked by hand', () => {
    const { shown, levels, rerender } = renderFilter({ autoFilters: DEFAULT_AUTO_SHEET_FILTERS })
    rerender({ autoFilters: AROUND_14 })

    press('EXPERT')
    expect(shown()).toEqual([Expert, Master, ReMaster])
    rerender({ autoFilters: { difficulties: [ReMaster], internalLevelValue: { min: 14.5, max: 15 } } })

    expect(shown()).toEqual([Expert, Master, ReMaster])
    expect(levels()).toEqual({ min: 13.4, max: 15 })
  })

  it('hand the list over to the visitor when they enter a level over the one Auto set', () => {
    const { shown, levels, rerender } = renderFilter({ autoFilters: DEFAULT_AUTO_SHEET_FILTERS })
    rerender({ autoFilters: AROUND_14 })

    enterLevel('Min', '12')

    expect(levels()).toEqual({ min: 12, max: 15 })
    expect(shown()).toEqual([Master, ReMaster])
    expect(JSON.parse(stored()!)).toEqual([Master, ReMaster])
    expect(chip('Auto').getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByText(setByAuto)).toBeNull()
    expect(savedForTheTab().internalLevelValue).toEqual({ min: 12, max: 15 })

    rerender({ autoFilters: { difficulties: [ReMaster], internalLevelValue: { min: 14.5, max: 15 } } })
    expect(levels()).toEqual({ min: 12, max: 15 })
  })

  it('leave Auto on when a visitor without scores enters a level', () => {
    const { levels } = renderFilter()

    enterLevel('Min', '12')

    expect(levels()).toEqual({ min: 12, max: 15 })
    expect(chip('Auto').getAttribute('aria-pressed')).toBe('true')
    expect(stored()).toBeNull()
  })

  it('go back to Auto with the Auto chip, which forgets the stored choice', () => {
    window.localStorage.setItem(SHEET_DIFFICULTIES_STORAGE_KEY, JSON.stringify([Expert]))
    const { shown, levels } = renderFilter({ autoFilters: AROUND_14 })
    expect(shown()).toEqual([Expert])
    expect(levels()).toEqual(EVERY_LEVEL)

    fireEvent.click(chip('Auto'))

    expect(shown()).toEqual([Master, ReMaster])
    expect(levels()).toEqual({ min: 13.4, max: 15 })
    expect(chip('Auto').getAttribute('aria-pressed')).toBe('true')
    expect(stored()).toBeNull()
  })

  it('count as filters on the trigger only when they differ from what Auto shows', async () => {
    const { countActiveSortFilters, getDefaultSheetSortFilterForm } = await import('../SheetSortFilter')
    const form = getDefaultSheetSortFilterForm()
    const followingAuto = {
      ...form,
      filters: { ...form.filters, difficulties: [Master, ReMaster], internalLevelValue: { min: 13.4, max: 15 } },
    }

    expect(countActiveSortFilters(form)).toBe(0)
    expect(countActiveSortFilters(followingAuto, AROUND_14)).toBe(0)
    expect(countActiveSortFilters(form, AROUND_14)).toBe(2)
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

    it('keep the difficulties and levels the link names, whatever Auto shows later', () => {
      const preset = { difficulties: [Master], internalLevelValue: { min: 5, max: 6 } }
      const { shown, levels, rerender } = renderFilter({ preset })
      expect(shown()).toEqual([Master])

      rerender({ autoFilters: AROUND_14 })

      expect(shown()).toEqual([Master])
      expect(levels()).toEqual({ min: 5, max: 6 })
    })

    it('become the visitor’s own once changed by hand', () => {
      const { shown } = renderFilter({ preset: { difficulties: [Master] } })
      press('EXPERT')

      expect(shown()).toEqual([Expert, Master])
      expect(JSON.parse(stored()!)).toEqual([Expert, Master])
    })
  })
})