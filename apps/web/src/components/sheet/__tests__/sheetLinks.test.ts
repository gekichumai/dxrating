import { DifficultyEnum, TypeEnum } from '@gekichumai/dxdata'
import { describe, expect, it } from 'vitest'
import { buildSheetLink, buildSheetShareLink } from '../sheetLinks'

describe('buildSheetLink', () => {
  it('builds an absolute sheet link with song, type, and difficulty params', () => {
    expect(
      buildSheetLink(
        {
          songId: 'song 100%',
          type: TypeEnum.DX,
          difficulty: DifficultyEnum.Master,
        },
        'https://dxrating.net',
      ),
    ).toBe('https://dxrating.net/songs/song%20100%25/dx/master')
  })

  it('builds links for UTAGE custom difficulty labels', () => {
    expect(
      buildSheetLink(
        {
          songId: 'utage-song',
          type: TypeEnum.UTAGE,
          difficulty: '【協】',
        },
        'https://dxrating.net',
      ),
    ).toBe('https://dxrating.net/songs/utage-song/utage/%E3%80%90%E5%8D%94%E3%80%91')
  })

  it('tags the copied link as a share, in the language it was copied from', () => {
    expect(
      buildSheetShareLink(
        { songId: 'song', type: TypeEnum.DX, difficulty: DifficultyEnum.Master },
        'https://dxrating.net',
        'ja',
      ),
    ).toBe('https://dxrating.net/ja/songs/song/dx/master?utm_source=chart_link&utm_medium=share')
  })
})