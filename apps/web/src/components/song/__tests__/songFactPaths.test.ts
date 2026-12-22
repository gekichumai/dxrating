import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { describe, expect, it } from 'vite-plus/test'
import { buildSearchQuerySeedSheets, SEARCH_QUERY_MAX_LENGTH } from '@/components/sheet/searchQuerySeed'
import { validateSearchParams } from '@/routes/index'
import { linkableDesigner, nameSearchPath, nameSearchQuery } from '../songFactPaths'

/** The query a name link opens, read back from its href the way the browser and the router read it */
const queryOf = (path: string) => new URL(path, 'https://dxrating.net').searchParams.get('q')

/** Every artist and chart designer the song pages link, with the song that credits them */
const catalogNames = () =>
  catalogSnapshot.songs.flatMap((song) => [
    { name: song.artist, songId: song.id },
    ...song.sheets.flatMap((sheet) => {
      const designer = linkableDesigner(sheet.noteDesigner)
      return designer ? [{ name: designer, songId: song.id }] : []
    }),
  ])

describe('nameSearchPath', () => {
  it('searches a name as written', () => {
    expect(nameSearchPath(' USAO ')).toBe('/?q=USAO')
    expect(queryOf(nameSearchPath('じん / バーチャル・シンガー')!)).toBe('じん / バーチャル・シンガー')
  })

  it('has no link for a blank name', () => {
    expect(nameSearchPath('   ')).toBeNull()
  })

  it('searches a name longer than the search accepts by its start, cut at a word break', () => {
    const name = `${'あ'.repeat(90)} ${'い'.repeat(20)}`
    expect(nameSearchQuery(name)).toBe('あ'.repeat(90))
    // Without a word break late enough, the cut falls at the limit
    expect(nameSearchQuery('う'.repeat(150))).toBe('う'.repeat(SEARCH_QUERY_MAX_LENGTH))
    // and never splits a surrogate pair
    const query = nameSearchQuery(`${'え'.repeat(SEARCH_QUERY_MAX_LENGTH - 1)}𠮷${'お'.repeat(10)}`)!
    expect(query).toBe('え'.repeat(SEARCH_QUERY_MAX_LENGTH - 1))
  })

  it('opens the search, never its error, for every artist and chart designer in the catalog', () => {
    const shortened: { name: string; songId: string; query: string }[] = []
    const names = catalogNames()
    // A blank artist stays text
    for (const { name } of names.filter(({ name }) => !name.trim())) expect(nameSearchPath(name)).toBeNull()

    for (const { name, songId } of names.filter(({ name }) => name.trim())) {
      const path = nameSearchPath(name)
      expect(path, name).not.toBeNull()
      const query = queryOf(path!)!
      expect(query.length, name).toBeLessThanOrEqual(SEARCH_QUERY_MAX_LENGTH)
      expect(() => validateSearchParams({ q: query }), name).not.toThrow()
      if (query !== name.trim()) shortened.push({ name, songId, query })
    }

    // A shortened name still finds the song that credits it (the catalog has two: anime tie-ins crediting a cast)
    for (const { name, songId, query } of shortened) {
      const results = buildSearchQuerySeedSheets(query, catalogSnapshot)
      expect(
        results.some((sheet) => sheet.songId === songId),
        name,
      ).toBe(true)
    }
  })
})