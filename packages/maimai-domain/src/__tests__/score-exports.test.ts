import { VersionEnum } from '@gekichumai/dxdata'
import { describe, expect, it } from 'vite-plus/test'
import vectors from '../../test-vectors/score-exports.json'
import { buildSongCatalog, type SongCatalogSource } from '../song-catalog'
import { serializeKamaitachiBatchManual, serializeScoresCsv, type ScoreExportEntry } from '../score-exports'

describe('score-exports test vectors', () => {
  it.each(vectors.cases.map((vector) => [vector.name, vector] as const))('%s', (_name, vector) => {
    const catalog = buildSongCatalog(vectors.catalog as unknown as SongCatalogSource, vector.version as VersionEnum)
    const entries = vector.entries as unknown as ScoreExportEntry[]

    const kamaitachi = serializeKamaitachiBatchManual(entries, catalog)
    expect(kamaitachi).toEqual(vector.expectedKamaitachi)

    const csv = serializeScoresCsv(entries, catalog, {
      bom: vector.csvOptions.bom,
      version: vector.version as VersionEnum,
    })
    expect(csv).toEqual(vector.expectedCsv)
  })

  it('defaults CSV BOM to true and formats \r/\n fields with RFC 4180 quotes', () => {
    const baseCatalog = vectors.catalog as unknown as SongCatalogSource
    const multilineCatalog = buildSongCatalog(
      {
        ...baseCatalog,
        songs: [
          ...baseCatalog.songs,
          {
            id: 'dsng_multiline1',
            category: 'maimai',
            title: 'Line 1\nLine "2"\r\nLine 3',
            artist: 'Artist',
            imageName: '000005.png',
            version: VersionEnum.CiRCLE,
            isNew: false,
            isLocked: false,
            searchAcronyms: [],
            sheets: [
              {
                id: 'dsht_multiline_mas',
                type: 'dx',
                difficulty: 'master',
                level: '12',
                internalLevelValue: 12.0,
                noteCounts: {},
                serverIds: ['jp'],
                isSpecial: false,
                version: VersionEnum.CiRCLE,
              },
            ],
          } as unknown as SongCatalogSource['songs'][number],
        ],
      },
      VersionEnum.CiRCLE,
    )

    const result = serializeScoresCsv([{ sheetId: 'dsht_multiline_mas', achievement: 990000 }], multilineCatalog)

    expect(result.csv.startsWith('\uFEFF')).toBe(true)
    expect(result.csv).toContain('"Line 1\nLine ""2""\r\nLine 3"')
  })

  it('skips entries with invalid achievement without throwing', () => {
    const catalog = buildSongCatalog(vectors.catalog as unknown as SongCatalogSource, VersionEnum.CiRCLE)
    const entries: ScoreExportEntry[] = [
      { sheetId: 'dsht_std_mas', achievement: 1010001 },
      { sheetId: 'dsht_std_exp', achievementRate: Number.NaN },
      { sheetId: 'dsht_std_adv', achievementRate: 100.5 },
    ]

    const kamaitachi = serializeKamaitachiBatchManual(entries, catalog)
    expect(kamaitachi.exportedCount).toBe(1)
    expect(kamaitachi.skippedUnmappedCount).toBe(2)

    const csv = serializeScoresCsv(entries, catalog)
    expect(csv.exportedCount).toBe(1)
    expect(csv.skippedUnmappedCount).toBe(2)
  })
})