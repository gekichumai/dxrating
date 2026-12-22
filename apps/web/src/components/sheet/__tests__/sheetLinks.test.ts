import { DifficultyEnum, TypeEnum } from '@gekichumai/dxdata'
import { describe, expect, it } from 'vite-plus/test'
import { buildSheetLink, buildSheetShareLink, buildSongHubChartPath, songHubChartAnchor } from '../sheetLinks'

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
describe('buildSongHubChartPath', () => {
  it("links a chart to its song hub, with the hash of the chart's row", () => {
    expect(
      buildSongHubChartPath({ songId: 'dsng_d3kkdkrcqj', type: TypeEnum.DX, difficulty: DifficultyEnum.Master }),
    ).toBe('/songs/dsng_d3kkdkrcqj#chart-dx-master')
  })

  it('encodes UTAGE difficulty labels in the hash; the decoded hash is the row id', () => {
    const sheet = { songId: 'dsng_utage', type: TypeEnum.UTAGE, difficulty: '【協】' }
    const path = buildSongHubChartPath(sheet)
    expect(path).toBe('/songs/dsng_utage#chart-utage-%E3%80%90%E5%8D%94%E3%80%91')
    expect(decodeURIComponent(path.split('#')[1]!)).toBe(songHubChartAnchor(sheet))
  })
})