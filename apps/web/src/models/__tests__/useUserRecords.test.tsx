import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { buildSongCatalog, calculateBest50, recommendRatingRaises, toRatingEntries } from '@gekichumai/maimai-domain'
import { act } from '@testing-library/react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { PlayEntry } from '@/components/rating/RatingCalculatorAddEntryForm'
import { RatingCalculatorContext } from '../context/RatingCalculatorContext'
import { useUserRecords } from '../useUserRecords'
import { groupUserRecords } from '../userRecords'

const catalog = buildSongCatalog(catalogSnapshot, 'MAGiCAL' as never)
vi.mock('@/catalog/CatalogContext', () => ({ useSongCatalog: () => catalog }))

const sheetId = 'dsht_8rsgpcbmn6'

function Count() {
  const { records } = useUserRecords()
  return <output>{records.length}</output>
}

const withEntries = (entries: PlayEntry[]) => (
  <RatingCalculatorContext.Provider value={{ entries, modifyEntries: {} as never }}>
    <Count />
  </RatingCalculatorContext.Provider>
)

describe('useUserRecords', () => {
  it('hydrates saved scores without a mismatch, then reveals them', async () => {
    const saved: PlayEntry[] = [{ sheetId, achievementRate: 100.1 }]
    const container = document.createElement('div')
    container.innerHTML = renderToString(withEntries([]))
    expect(container.textContent).toBe('0')
    const errors: unknown[] = []
    await act(async () => {
      hydrateRoot(container, withEntries(saved), { onRecoverableError: (error) => errors.push(error) })
    })
    expect(errors).toEqual([])
    expect(container.textContent).toBe('1')
  })
})

describe('groupUserRecords', () => {
  const group = (entries: PlayEntry[]) => groupUserRecords(entries, () => null).get(sheetId)!

  it('keeps flags earned in a lower-scoring duplicate', () => {
    const record = group([
      { sheetId, achievementRate: 100.1, comboFlag: 'fc', syncFlag: null },
      { sheetId, achievementRate: 99.9, comboFlag: 'ap', syncFlag: 'fsd' },
    ])
    expect(record.best).toEqual({
      achievementRate: 100.1,
      comboFlag: 'ap',
      syncFlag: 'fsd',
      dxScore: null,
      best50Bucket: null,
    })
  })

  it('keeps the highest DX score across duplicates, wherever it was earned', () => {
    const record = group([
      { sheetId, achievementRate: 100.1, dxScore: 2300 },
      { sheetId, achievementRate: 99.9, dxScore: 2350 },
      { sheetId, achievementRate: 99.5 },
    ])
    expect(record.best.dxScore).toBe(2350)
    expect(group([{ sheetId, achievementRate: 100 }]).best.dxScore).toBeNull()
  })

  it('merges flags of equal-score duplicates', () => {
    const record = group([
      { sheetId, achievementRate: 100, comboFlag: 'fcp', syncFlag: 'fsdp' },
      { sheetId, achievementRate: 100, comboFlag: 'app', syncFlag: 'fs' },
    ])
    expect(record.best).toEqual({
      achievementRate: 100,
      comboFlag: 'app',
      syncFlag: 'fsdp',
      dxScore: null,
      best50Bucket: null,
    })
  })

  it('keeps a bucket hint carried by a lower-scoring duplicate', () => {
    const record = group([
      { sheetId, achievementRate: 100.1 },
      { sheetId, achievementRate: 99, providerConfig: { divingFish: { ratingEligibility: 'b35' } } },
    ])
    expect(record.best.best50Bucket).toBe('b35')
  })
})

describe('toRatingEntries', () => {
  it('keeps duplicates and maps the persisted Diving Fish bucket to a source hint', () => {
    const entries = toRatingEntries(
      [
        { sheetId, achievementRate: 100.5, comboFlag: 'ap' },
        { sheetId, achievementRate: 100.6, providerConfig: { divingFish: { ratingEligibility: 'b15' } } },
      ],
      catalog,
    )
    expect(entries).toHaveLength(2)
    expect(entries[1]!.source).toEqual({ provider: 'diving-fish', best50Bucket: 'b15' })
    expect(entries[0]!.identity).toBeDefined()
  })
})
describe('grouped bucket hints agree with calculateBest50', () => {
  const version = 'PRiSM' as never
  const cnCatalog = buildSongCatalog(catalogSnapshot, version)
  const cnMasters = cnCatalog.sheets.filter(
    (s) => s.difficulty === 'master' && s.serverIds.includes('cn') && s.isRatingEligible,
  )
  const fillers = cnMasters.filter((s) => s.version === 'PRiSM' && s.internalLevelValue >= 13).slice(0, 15)
  // An old chart: B35 by version, B15 by the provider hint on its lower-scoring duplicate
  const target = cnMasters.find(
    (s) => s.version === 'FiNALE' && s.internalLevelValue >= 12 && s.internalLevelValue < 13,
  )!
  const hint = { divingFish: { ratingEligibility: 'b15' as const } }

  it.each([
    ['hinted duplicate last', false],
    ['hinted duplicate first', true],
  ])('prefers a Diving Fish hint over a non-hinted source (%s)', (_case, hintedFirst) => {
    const high: PlayEntry = { sheetId: target.id, achievementRate: 99, source: { provider: 'lxns' } as never }
    const low: PlayEntry = { sheetId: target.id, achievementRate: 98, providerConfig: hint }
    const entries: PlayEntry[] = [
      ...fillers.map((s) => ({ sheetId: s.id, achievementRate: 100.5, providerConfig: hint })),
      ...(hintedFirst ? [low, high] : [high, low]),
    ]
    const ratingEntries = toRatingEntries(entries, cnCatalog)
    const best50 = calculateBest50({ catalog: cnCatalog, version, region: 'cn', entries: ratingEntries })
    expect(best50.b15).toHaveLength(15)
    const grouped = groupUserRecords(entries, (id) => cnCatalog.getById(id))
    expect(grouped.get(target.id)!.best.best50Bucket).toBe('b15')
    const records = new Map([...grouped].map(([id, r]) => [id, r.best]))
    const [rec] = recommendRatingRaises({ sheets: [target], best50, records, version, region: 'cn' })
    const recalculated = (rate: number) =>
      calculateBest50({
        catalog: cnCatalog,
        version,
        region: 'cn',
        entries: [...ratingEntries, { ...ratingEntries.at(-1)!, achievementRate: rate, source: undefined }],
      }).statistics.b50Sum - best50.statistics.b50Sum
    // The hinted B15 entry already outranks what a raise could reach, so none is recommended, and calculateBest50
    // agrees that even 100.5% would not raise the sum
    expect(rec).toBeUndefined()
    expect(recalculated(100.5)).toBe(0)
  })

  it('recommends the raise that calculateBest50 counts when the hinted chart can enter B15', () => {
    // The fillers sit low enough that the hinted chart reaches B15 with a raise, but not with its current score
    const entries: PlayEntry[] = [
      ...fillers.map((s) => ({ sheetId: s.id, achievementRate: 97, providerConfig: hint })),
      { sheetId: target.id, achievementRate: 90, providerConfig: hint },
    ]
    const ratingEntries = toRatingEntries(entries, cnCatalog)
    const best50 = calculateBest50({ catalog: cnCatalog, version, region: 'cn', entries: ratingEntries })
    expect(best50.b15.map((e) => e.entry.sheetId)).not.toContain(target.id)
    const grouped = groupUserRecords(entries, (id) => cnCatalog.getById(id))
    expect(grouped.get(target.id)!.best.best50Bucket).toBe('b15')
    const records = new Map([...grouped].map(([id, r]) => [id, r.best]))
    const [rec] = recommendRatingRaises({ sheets: [target], best50, records, version, region: 'cn' })
    expect(rec).toMatchObject({ bucket: 'b15', currentAchievement: 90 })
    const raised = calculateBest50({
      catalog: cnCatalog,
      version,
      region: 'cn',
      entries: [...ratingEntries, { ...ratingEntries.at(-1)!, achievementRate: rec!.targetAchievement }],
    })
    expect(rec!.gain).toBeGreaterThan(0)
    expect(rec!.gain).toBe(raised.statistics.b50Sum - best50.statistics.b50Sum)
  })
})
describe('conflicting bucket hints across duplicates', () => {
  const version = 'PRiSM' as never
  const cnCatalog = buildSongCatalog(catalogSnapshot, version)
  const cnMasters = cnCatalog.sheets.filter(
    (s) => s.difficulty === 'master' && s.serverIds.includes('cn') && s.isRatingEligible,
  )
  const fillers = cnMasters.filter((s) => s.version === 'PRiSM' && s.internalLevelValue >= 13).slice(0, 15)
  const target = cnMasters.find(
    (s) => s.version === 'FiNALE' && s.internalLevelValue >= 12 && s.internalLevelValue < 13,
  )!

  it.each([
    ['AP/B15 last', false],
    ['AP/B15 first', true],
  ])('keeps the hint calculateBest50 uses (%s)', (_case, apFirst) => {
    const fc: PlayEntry = {
      sheetId: target.id,
      achievementRate: 99,
      comboFlag: 'fc',
      providerConfig: { divingFish: { ratingEligibility: 'b35' } },
    }
    const ap: PlayEntry = {
      sheetId: target.id,
      achievementRate: 99,
      comboFlag: 'ap',
      providerConfig: { divingFish: { ratingEligibility: 'b15' } },
    }
    const entries: PlayEntry[] = [
      ...fillers.map((s) => ({
        sheetId: s.id,
        achievementRate: 100.5,
        providerConfig: { divingFish: { ratingEligibility: 'b15' as const } },
      })),
      ...(apFirst ? [ap, fc] : [fc, ap]),
    ]
    const ratingEntries = toRatingEntries(entries, cnCatalog)
    const best50 = calculateBest50({ catalog: cnCatalog, version, region: 'cn', entries: ratingEntries })
    expect(best50.b15).toHaveLength(15)
    const grouped = groupUserRecords(entries, (id) => cnCatalog.getById(id))
    // The AP entry rates one point higher: calculateBest50 keeps its B15 hint
    expect(grouped.get(target.id)!.best.best50Bucket).toBe('b15')
    const records = new Map([...grouped].map(([id, r]) => [id, r.best]))
    const recs = recommendRatingRaises({ sheets: [target], best50, records, version, region: 'cn' })
    const recalculated = (rate: number, comboFlag: PlayEntry['comboFlag']) =>
      calculateBest50({
        catalog: cnCatalog,
        version,
        region: 'cn',
        entries: [...ratingEntries, { ...ratingEntries.at(-1)!, achievementRate: rate, comboFlag, source: undefined }],
      }).statistics.b50Sum - best50.statistics.b50Sum
    for (const rec of recs)
      expect(rec.gain).toBe(recalculated(rec.targetAchievement, records.get(target.id)!.comboFlag))
    expect(recalculated(99.5, 'fc')).toBe(0)
    expect(recs).toEqual([])
  })
})