import { CategoryEnum, DifficultyEnum } from '@gekichumai/dxdata'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { describe, expect, it } from 'vite-plus/test'
import { buildCatalogSlice, toCatalogMeta } from '@/catalog/catalogSource'
import { SHEET_LIST_FIRST_SCREEN_ROWS } from '@/components/sheet/SheetListContainer'
import { getDefaultSheetSortFilterForm, withGenreFilter } from '@/components/sheet/SheetSortFilter'
import { getSheetListFirstScreen, getSheetListFirstScreenSongs, searchSortFilter } from '../SheetList'

describe('home page catalog slice', () => {
  it('holds the songs of the first rows of the default list, and renders those rows in the same order', () => {
    const songs = getSheetListFirstScreenSongs(catalogSnapshot)
    const slice = buildCatalogSlice(toCatalogMeta(catalogSnapshot), songs)

    const fullRows = getSheetListFirstScreen(catalogSnapshot)
    expect(fullRows).toHaveLength(SHEET_LIST_FIRST_SCREEN_ROWS)
    expect(getSheetListFirstScreen(slice).map((row) => row.id)).toEqual(fullRows.map((row) => row.id))
    // a few songs, not the catalog
    expect(songs.length).toBeLessThanOrEqual(SHEET_LIST_FIRST_SCREEN_ROWS)
  })

  it('lists no Basic or Advanced chart in the first rows the server renders', () => {
    const difficulties = new Set(getSheetListFirstScreen(catalogSnapshot).map((row) => row.difficulty))

    expect(difficulties.has(DifficultyEnum.Basic)).toBe(false)
    expect(difficulties.has(DifficultyEnum.Advanced)).toBe(false)
    expect(difficulties.has(DifficultyEnum.Master)).toBe(true)
  })

  it('holds the first rows of one genre for a genre link, so the server renders that list', () => {
    const songs = getSheetListFirstScreenSongs(catalogSnapshot, CategoryEnum.東方Project)
    const slice = buildCatalogSlice(toCatalogMeta(catalogSnapshot), songs)
    const form = withGenreFilter(getDefaultSheetSortFilterForm(), CategoryEnum.東方Project)

    const rows = getSheetListFirstScreen(slice, undefined, form)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.category === CategoryEnum.東方Project)).toBe(true)
    expect(rows.map((row) => row.id)).toEqual(
      getSheetListFirstScreen(catalogSnapshot, undefined, form).map((row) => row.id),
    )
  })
})

describe('the filters a search runs with', () => {
  const withLevel = (internalLevelValue: { min: number; max: number }, levelFromAuto: boolean) => {
    const form = getDefaultSheetSortFilterForm()
    const difficulties = [DifficultyEnum.Master, DifficultyEnum.ReMaster]
    return { ...form, filters: { ...form.filters, difficulties, internalLevelValue, levelFromAuto } }
  }

  it('leave out the level range Auto chose, and keep its difficulties', () => {
    const filters = searchSortFilter(withLevel({ min: 13.4, max: 15 }, true)).filters

    expect(filters.internalLevelValue).toBeUndefined()
    expect(filters.difficulties).toEqual([DifficultyEnum.Master, DifficultyEnum.ReMaster])
  })

  it('keep a level range the visitor or a link set, even one equal to what Auto would choose', () => {
    const form = withLevel({ min: 13.4, max: 15 }, false)

    expect(searchSortFilter(form)).toBe(form)
  })
})