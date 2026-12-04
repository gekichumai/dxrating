import { CategoryEnum, DifficultyEnum, VersionEnum } from '@gekichumai/dxdata'
import { describe, expect, it } from 'vitest'
import { validateSearchParams } from '@/routes/index'
import { parseSheetFilterLink, sheetFilterLinkSearch } from '../sheetFilterLink'

describe('sheet filter links', () => {
  it('round-trips genre, versions, an internal level range and difficulties through the address', () => {
    const preset = {
      categories: [CategoryEnum.Popsアニメ],
      versions: [VersionEnum.FESTiVAL, VersionEnum.FESTiVALPLUS],
      internalLevelValue: { min: 13.6, max: 14 },
      difficulties: [DifficultyEnum.Master],
    }
    const search = sheetFilterLinkSearch(preset)
    expect(search).toEqual({
      genre: 'POPS＆アニメ',
      versions: 'festival,festival-plus',
      constant: '13.6-14.0',
      difficulties: 'master',
    })
    expect(parseSheetFilterLink(validateSearchParams({ ...search }))).toEqual(preset)
  })

  it('marks a link that sets no filter, so the list starts from the defaults rather than the saved filters', () => {
    const search = sheetFilterLinkSearch({})
    expect(search).toEqual({ filters: 'default' })
    expect(parseSheetFilterLink(validateSearchParams({ q: 'Demo artist', ...search }))).toEqual({})
    // The marker is only added when nothing else is set
    expect(sheetFilterLinkSearch({ difficulties: [DifficultyEnum.Master] })).toEqual({ difficulties: 'master' })
  })

  it('ignores values a link gets wrong, one parameter at a time', () => {
    expect(
      parseSheetFilterLink({ genre: 'nope', versions: 'festival,nope', constant: '14-13', difficulties: 'x' }),
    ).toEqual({ versions: [VersionEnum.FESTiVAL] })
    expect(parseSheetFilterLink({ constant: '0-20' })).toBeNull()
    expect(parseSheetFilterLink({})).toBeNull()
  })
})