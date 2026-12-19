import { describe, expect, it, vi } from 'vitest'
import { getCatalogDocument } from '@/catalog/catalogSource'
import { SEARCH_QUERY_MAX_LENGTH } from '@/components/sheet/searchQuerySeed'
import { Route, loadSearchRouteData, validateSearchParams } from '../index'

vi.mock('@/pages/SheetList', () => ({
  SheetList: () => null,
}))
vi.mock('@/components/home/HomeHub', () => ({
  HomeHub: () => null,
}))

describe('home route (chart search)', () => {
  it('renders during SSR so direct query URLs can show seeded results', () => {
    expect(Route.options.ssr).toBe(true)
  })

  it('loads seed sheets for a prefilled query parameter', async () => {
    const { seedSheets } = await loadSearchRouteData({ q: '螺旋' }, { withSeeds: true })

    expect(seedSheets.map((sheet) => sheet.title)).toContain('ガラテアの螺旋')
    expect(seedSheets[0]?.path).toMatch(/^\/songs\//)
  })

  it('skips seed sheets in the browser, where the complete catalog shows the results', async () => {
    const { seedSheets } = await loadSearchRouteData({ q: '螺旋' }, { withSeeds: false })

    expect(seedSheets).toEqual([])
  })

  describe('seeds the difficulties the list starts on, so the rows do not change when the list takes over', () => {
    const seedDifficulties = async (search: Record<string, unknown>) => {
      const { seedSheets } = await loadSearchRouteData(validateSearchParams(search), { withSeeds: true })
      return [...new Set(seedSheets.map((sheet) => sheet.difficulty))].sort()
    }

    it('Expert and above for a plain query', async () => {
      expect(await seedDifficulties({ q: '螺旋' })).toEqual(['expert', 'master', 'remaster'])
    })

    it('every difficulty for a link preset that names none, as the daily puzzle’s artist link', async () => {
      expect(await seedDifficulties({ q: 'USAO', filters: 'default' })).toEqual(
        expect.arrayContaining(['basic', 'advanced', 'expert', 'master']),
      )
    })

    it('only the difficulties a link preset names', async () => {
      expect(await seedDifficulties({ q: '螺旋', difficulties: 'basic' })).toEqual(['basic'])
    })

    it('reloads when the preset leaves the address', () => {
      const deps = Route.options.loaderDeps as (input: { search: ReturnType<typeof validateSearchParams> }) => unknown

      expect(deps({ search: validateSearchParams({ q: '螺旋', difficulties: 'basic' }) })).not.toEqual(
        deps({ search: validateSearchParams({ q: '螺旋' }) }),
      )
    })
  })

  it('rejects oversized queries before loading search results', async () => {
    const oversizedQuery = 'a'.repeat(SEARCH_QUERY_MAX_LENGTH + 1)

    expect(Route.options.validateSearch).toBe(validateSearchParams)
    expect(() => validateSearchParams({ q: oversizedQuery })).toThrow(RangeError)
    await expect(loadSearchRouteData({ q: oversizedQuery }, { withSeeds: true })).rejects.toThrow(RangeError)
  })

  it('loads the hub modules (recently added songs) when no query is entered', async () => {
    const { recentSongs, seedSheets } = await loadSearchRouteData({})

    expect(seedSheets).toEqual([])
    expect(recentSongs.length).toBeGreaterThan(0)
    expect(new Set(recentSongs.map((song) => song.songId)).size).toBe(recentSongs.length)
    expect(recentSongs[0]?.href).toMatch(/^\/songs\//)
  })

  it('takes a known genre from ?genre= and drops anything else', () => {
    expect(validateSearchParams({ genre: 'POPS＆アニメ' }).genre).toBe('POPS＆アニメ')
    expect(validateSearchParams({ genre: 'jazz' }).genre).toBeUndefined()
    expect(validateSearchParams({ genre: 3 }).genre).toBeUndefined()
  })

  it('opens a genre link as the list alone, without the hub modules', async () => {
    const { recentSongs } = await loadSearchRouteData(validateSearchParams({ genre: '東方Project' }))

    expect(recentSongs).toEqual([])
  })

  it('keeps the seed rows of a search to the genre of a genre link', async () => {
    const document = await getCatalogDocument()
    const categoryOf = new Map(document.songs.map((song) => [song.id, song.category]))
    const genresOf = (sheets: Array<{ songId: string }>) => new Set(sheets.map((sheet) => categoryOf.get(sheet.songId)))

    // USAO has charts in several genres: unfiltered, the first rows are other genres' charts, shown under the chip
    const { seedSheets: allGenres } = await loadSearchRouteData({ q: 'USAO' }, { withSeeds: true })
    expect([...genresOf(allGenres)].some((genre) => genre !== '東方Project')).toBe(true)

    const { seedSheets } = await loadSearchRouteData(validateSearchParams({ q: 'USAO', genre: '東方Project' }), {
      withSeeds: true,
    })
    expect(seedSheets.length).toBeGreaterThan(0)
    expect(genresOf(seedSheets)).toEqual(new Set(['東方Project']))
  })

  it('skips the hub modules while a query shows search results', async () => {
    const { recentSongs } = await loadSearchRouteData({ q: '螺旋' })

    expect(recentSongs).toEqual([])
  })

  it('names the chart in the tab title while its dialog is open', async () => {
    // 君の知らない物語, DX MASTER
    const search = { songId: 'dsng_kkx38yfx4t', type: 'dx', difficulty: 'master' }
    const loaderData = await loadSearchRouteData(search)
    expect(loaderData.dialogSheet?.song.title).toBe('君の知らない物語')

    const head = (data: unknown, locale: string) =>
      Route.options.head!({ loaderData: data, match: { search: { locale } }, matches: [] } as never) as {
        meta: Array<{ title?: string }>
      }
    const titles = (data: unknown, locale: string) => head(data, locale).meta.filter((entry) => 'title' in entry)

    const [dialogTitle] = titles(loaderData, 'en')
    expect(titles(loaderData, 'en')).toHaveLength(1)
    expect(dialogTitle?.title).toContain('君の知らない物語')
    expect(titles(loaderData, 'ja')[0]?.title).toContain('君の知らない物語')
    // The level and the constant depend on the visitor's game version, which the server does not know
    expect(loaderData.dialogSheet?.sheet).not.toHaveProperty('level')
    expect(dialogTitle?.title).not.toMatch(/Lv\.|\(\d+\.\d\)|譜面定数/)
    expect(titles(loaderData, 'ja')[0]?.title).not.toMatch(/Lv\.|譜面定数/)
    expect(dialogTitle?.title).toMatch(/MASTER/)

    const [searchTitle] = titles(await loadSearchRouteData({}), 'en')
    expect(searchTitle?.title).not.toContain('君の知らない物語')
  })

  it('keeps the search title for a dialog link the catalog does not have', async () => {
    const loaderData = await loadSearchRouteData({ songId: 'dsng_missing', type: 'dx', difficulty: 'master' })
    expect(loaderData.dialogSheet).toBeUndefined()
  })
})