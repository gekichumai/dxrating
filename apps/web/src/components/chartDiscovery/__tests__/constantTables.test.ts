import type { Sheet, Song, SongCatalogDocument } from '@gekichumai/dxdata'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { describe, expect, it } from 'vitest'
import {
  CONSTANT_TABLE_LEVELS,
  CONSTANT_TABLE_VERSION,
  buildConstantTable,
  constantTablePath,
  constantTableLevelOf,
  parseConstantTableSlug,
} from '../constantTables'

describe('constant table slugs', () => {
  it('round-trips + levels through the p slug', () => {
    expect(constantTablePath('14+')).toBe('/constants/14p')
    expect(parseConstantTableSlug('14p')).toBe('14+')
    expect(parseConstantTableSlug('14P')).toBe('14+')
    expect(parseConstantTableSlug('14')).toBe('14')
    expect(parseConstantTableSlug('9')).toBeNull()
    expect(constantTableLevelOf('13+')).toBe('13+')
    expect(constantTableLevelOf('8')).toBeNull()
  })
})

describe('buildConstantTable', () => {
  it('groups every chart of the level by internal level, high to low', () => {
    const table = buildConstantTable(catalogSnapshot, '14+')

    expect(table.chartCount).toBeGreaterThan(50)
    const constants = table.groups.map((group) => Number(group.constant))
    expect(constants).toEqual([...constants].sort((a, b) => b - a))
    for (const group of table.groups) {
      for (const chart of group.charts) {
        expect(chart.internalLevelValue.toFixed(1)).toBe(group.constant)
        expect(['dx', 'std']).toContain(chart.type)
        expect(chart.href).toMatch(/^\/songs\/dsng_/)
        expect(chart.ratingSssPlus).toBeGreaterThan(chart.ratingSss)
      }
    }
  })

  it('computes the single-chart rating at SSS+', () => {
    const chart = buildConstantTable(catalogSnapshot, '14+').groups[0]!.charts[0]!
    expect(chart.ratingSssPlus).toBe(
      Math.floor((Math.round(chart.internalLevelValue * 10) * 1005000 * 224) / 100000000),
    )
  })

  it('has a non-empty table for every listed level', () => {
    for (const level of CONSTANT_TABLE_LEVELS) {
      expect(buildConstantTable(catalogSnapshot, level).chartCount, level).toBeGreaterThan(0)
    }
  })
})
const sheetOf = (overrides: Partial<Sheet>): Sheet => ({
  id: 'dsht_aaaaaaaaaa',
  type: 'dx',
  difficulty: 'master',
  level: '14+',
  internalLevelValue: 14.7,
  noteCounts: { total: 1000 },
  serverIds: ['jp'],
  isSpecial: false,
  version: CONSTANT_TABLE_VERSION,
  releaseDate: '2026-11-27',
  ...overrides,
})

const documentOf = (sheets: Sheet[]): SongCatalogDocument => ({
  ...catalogSnapshot,
  versions: [{ version: CONSTANT_TABLE_VERSION, releaseDate: '2026-09-17' }],
  songs: sheets.map(
    (sheet, index): Song => ({
      id: `dsng_${String(index).padStart(10, 'a')}`,
      category: 'maimai',
      title: `Song ${index}`,
      artist: 'Artist',
      imageName: 'x.png',
      version: CONSTANT_TABLE_VERSION,
      isNew: true,
      isLocked: false,
      searchAcronyms: [],
      sheets: [sheet],
    }),
  ),
})

describe('constant table freshness', () => {
  it('names the version and the catalog build time', () => {
    const table = buildConstantTable(catalogSnapshot, '14+')
    expect(table.version).toBe(CONSTANT_TABLE_VERSION)
    expect(table.updatedAt).toBe(catalogSnapshot.updatedAt)
  })

  it('lists the charts of the latest release date at the level, in table order', () => {
    const table = buildConstantTable(
      documentOf([
        sheetOf({ id: 'dsht_old0000000', releaseDate: '2026-10-29', internalLevelValue: 14.9 }),
        sheetOf({ id: 'dsht_new0000000', releaseDate: '2026-11-27', internalLevelValue: 14.6 }),
        sheetOf({ id: 'dsht_new1111111', releaseDate: '2026-11-27', internalLevelValue: 14.8 }),
      ]),
      '14+',
    )
    expect(table.latest?.releaseDate).toBe('2026-11-27')
    expect(table.latest?.charts.map((chart) => chart.sheetId)).toEqual(['dsht_new1111111', 'dsht_new0000000'])
  })

  it('has no latest charts when the level got nothing in the current version', () => {
    const table = buildConstantTable(documentOf([sheetOf({ releaseDate: '2025-07-11' })]), '14+')
    expect(table.latest).toBeNull()
  })

  it('lists the internal levels that changed from the previous version, biggest move first', () => {
    // Released in PRiSM PLUS (2025-03-13), so CiRCLE PLUS had every one of them but the last
    const table = buildConstantTable(
      documentOf([
        sheetOf({
          id: 'dsht_up11111111',
          level: '13+',
          releaseDate: '2025-03-13',
          internalLevelValue: 13.8,
          multiverInternalLevelValue: { 'CiRCLE PLUS': 13.7 },
        }),
        sheetOf({
          id: 'dsht_up33333333',
          level: '13+',
          releaseDate: '2025-03-13',
          internalLevelValue: 13.7,
          multiverInternalLevelValue: { 'CiRCLE PLUS': 13.4 },
        }),
        sheetOf({
          id: 'dsht_same000000',
          level: '13+',
          releaseDate: '2025-03-13',
          internalLevelValue: 13.9,
          multiverInternalLevelValue: { 'CiRCLE PLUS': 13.9 },
        }),
        sheetOf({
          id: 'dsht_down000000',
          level: '13+',
          releaseDate: '2025-03-13',
          internalLevelValue: 13.6,
          multiverInternalLevelValue: { 'CiRCLE PLUS': 13.7 },
        }),
        sheetOf({ id: 'dsht_noprev0000', level: '13+', releaseDate: '2025-03-13', internalLevelValue: 13.6 }),
        // New in the current version: the version before never had it, whatever the catalog says for it
        sheetOf({
          id: 'dsht_newinver00',
          level: '13+',
          releaseDate: '2026-10-16',
          internalLevelValue: 13.6,
          multiverInternalLevelValue: { 'CiRCLE PLUS': 13.2 },
        }),
      ]),
      '13+',
    )
    expect(table.changes.map(({ chart, from, to }) => [chart.sheetId, from, to])).toEqual([
      ['dsht_up33333333', 13.4, 13.7],
      ['dsht_up11111111', 13.7, 13.8],
      ['dsht_down000000', 13.7, 13.6],
    ])
  })

  it('finds the current version changes in the real catalog', () => {
    const changes = CONSTANT_TABLE_LEVELS.flatMap((level) => buildConstantTable(catalogSnapshot, level).changes)
    expect(changes.length).toBeGreaterThan(0)
    for (const { chart, from, to } of changes) {
      expect(to).toBe(chart.internalLevelValue)
      expect(from).not.toBe(to)
    }
  })

  it('keeps a chart the catalog marks as an estimate (`14+?`) in its level, marked', () => {
    const table = buildConstantTable(
      documentOf([sheetOf({ id: 'dsht_estimate00', level: '14+?', internalLevelValue: 14.6 }), sheetOf({})]),
      '14+',
    )
    const charts = table.groups.flatMap((group) => group.charts)
    expect(charts.find((chart) => chart.sheetId === 'dsht_estimate00')?.estimated).toBe(true)
    expect(charts.find((chart) => chart.sheetId === 'dsht_aaaaaaaaaa')?.estimated).toBeUndefined()
  })
})