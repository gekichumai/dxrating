import { Effect } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import { asServedByNet, syntheticIcon } from '../../test/net-profile-fixtures'
import { assetPath, decodeNetAssetIndex, packIndexEntries } from './asset-index'
import { assertAssetsRemote, backfillNetAssets, promoteNetAssets, type BackfillDependencies } from './backfill'
import { fingerprint } from './fingerprint'

const KNOWN = 'https://maimaidx-eng.com/maimai-mobile/img/Icon/1111111111111111.png'
const UNKNOWN = 'https://maimaidx.jp/maimai-mobile/img/Icon/2222222222222222.png'
const BROKEN = 'https://maimaidx.jp/maimai-mobile/img/Icon/3333333333333333.png'

/** A bucket, CDN, maimai NET and database in memory; icon 7 is hosted, icon 8 only exists on NET */
const world = async (options: { cdnServesUploads?: boolean } = {}) => {
  const hostedIcon = await syntheticIcon(7)
  const net = new Map<string, Uint8Array>([
    [KNOWN, new Uint8Array(await asServedByNet(hostedIcon))],
    [UNKNOWN, new Uint8Array(await syntheticIcon(8))],
    [BROKEN, new TextEncoder().encode('<html>not an image</html>')],
  ])
  const bucket = new Map<string, Uint8Array>([[assetPath('icon', 7), new Uint8Array(hostedIcon)]])
  const resolutions = new Map<string, { cdnPath: string; resolvedBy: string }>()
  const uploads: string[] = []
  const dependencies: BackfillDependencies = {
    index: decodeNetAssetIndex({
      source: 'synthetic',
      icon: packIndexEntries('icon', [[7, await fingerprint(hostedIcon, 'icon')]]),
      plate: '',
    }),
    fetchNetImage: async (url) => {
      const image = net.get(url)
      if (!image) throw new Error('404')
      return image
    },
    loadHostedAsset: async (path) => bucket.get(path),
    upload: async (bytes, path) => {
      uploads.push(path)
      if (!bucket.has(path)) bucket.set(path, bytes) // --ignore-existing
    },
    readCdn: async (path) => (options.cdnServesUploads === false ? undefined : bucket.get(path)),
    recordResolution: async (id, cdnPath, resolvedBy) => {
      if (resolutions.has(id)) return false
      resolutions.set(id, { cdnPath, resolvedBy })
      return true
    },
    recordPromotion: async (id, from, to) => {
      const current = resolutions.get(id)
      if (current?.cdnPath !== from) return false
      resolutions.set(id, { ...current, cdnPath: to })
      return true
    },
  }
  return { dependencies, bucket, resolutions, uploads }
}

const rows = [
  { id: 'dpa_known00000000000', kind: 'icon' as const, sourceUrl: KNOWN },
  { id: 'dpa_unknown000000000', kind: 'icon' as const, sourceUrl: UNKNOWN },
  { id: 'dpa_broken0000000000', kind: 'icon' as const, sourceUrl: BROKEN },
]

describe('NET asset backfill', () => {
  it('publishes what we host, or else the NET image, under our own id, and skips what is not an image', async () => {
    const { dependencies, bucket, resolutions, uploads } = await world()
    const outcomes = await Effect.runPromise(backfillNetAssets(rows, dependencies))
    const known = `assetbundle/net-icon/${rows[0]!.id}.png`
    const unknown = `assetbundle/net-icon/${rows[1]!.id}.png`
    expect(outcomes).toEqual([
      { id: rows[0]!.id, outcome: 'matched', cdnPath: known },
      { id: rows[1]!.id, outcome: 'uploaded', cdnPath: unknown },
      { id: rows[2]!.id, outcome: 'failed', reason: expect.stringContaining('NET image') },
    ])
    expect(uploads).toEqual([known, unknown])
    // a match is the hosted asset's own bytes, never the NET re-encode
    expect(bucket.get(known)).toEqual(bucket.get(assetPath('icon', 7)))
    expect(bucket.get(unknown)).toEqual(await dependencies.fetchNetImage(UNKNOWN))
    expect(Object.fromEntries(resolutions)).toEqual({
      [rows[0]!.id]: { cdnPath: known, resolvedBy: 'operator_match' },
      [rows[1]!.id]: { cdnPath: unknown, resolvedBy: 'operator_upload' },
    })
    for (const { cdnPath } of resolutions.values())
      expect(cdnPath).toMatch(/^assetbundle\/net-icon\/dpa_[a-z0-9]{16}\.png$/)
  })

  it('moves a row an import resolved to a game asset under our own id, leaving the game asset alone', async () => {
    const { dependencies, bucket, resolutions } = await world()
    const gameAsset = assetPath('icon', 7)
    const id = 'dpa_indexed000000000'
    resolutions.set(id, { cdnPath: gameAsset, resolvedBy: 'index' })
    const hosted = bucket.get(gameAsset)

    const dry = await Effect.runPromise(
      promoteNetAssets([{ id, kind: 'icon', cdnPath: gameAsset }], dependencies, { dryRun: true }),
    )
    expect(dry).toEqual([{ id, outcome: 'promoted', cdnPath: `assetbundle/net-icon/${id}.png` }])
    expect(resolutions.get(id)?.cdnPath).toBe(gameAsset)

    const [outcome] = await Effect.runPromise(
      promoteNetAssets([{ id, kind: 'icon', cdnPath: gameAsset }], dependencies),
    )
    expect(outcome).toEqual({ id, outcome: 'promoted', cdnPath: `assetbundle/net-icon/${id}.png` })
    expect(resolutions.get(id)).toEqual({ cdnPath: `assetbundle/net-icon/${id}.png`, resolvedBy: 'index' })
    expect(bucket.get(`assetbundle/net-icon/${id}.png`)).toEqual(hosted)
    expect(bucket.get(gameAsset)).toEqual(hosted)

    // a row that moved meanwhile keeps where it went
    resolutions.set(id, { cdnPath: 'assetbundle/icon/ui_icon_000001.png', resolvedBy: 'manual' })
    const [raced] = await Effect.runPromise(promoteNetAssets([{ id, kind: 'icon', cdnPath: gameAsset }], dependencies))
    expect(raced).toEqual({ id, outcome: 'raced' })
    expect(resolutions.get(id)?.resolvedBy).toBe('manual')
  })

  it('does not promote when the CDN does not serve the copy', async () => {
    const { dependencies, resolutions } = await world({ cdnServesUploads: false })
    const gameAsset = assetPath('icon', 7)
    resolutions.set('dpa_indexed000000000', { cdnPath: gameAsset, resolvedBy: 'index' })
    const [outcome] = await Effect.runPromise(
      promoteNetAssets([{ id: 'dpa_indexed000000000', kind: 'icon', cdnPath: gameAsset }], dependencies),
    )
    expect(outcome).toEqual({ id: 'dpa_indexed000000000', outcome: 'failed', reason: expect.stringContaining('CDN') })
    expect(resolutions.get('dpa_indexed000000000')?.cdnPath).toBe(gameAsset)
  })

  it('changes nothing on a dry run', async () => {
    const { dependencies, resolutions, uploads } = await world()
    const outcomes = await Effect.runPromise(backfillNetAssets(rows.slice(0, 2), dependencies, { dryRun: true }))
    expect(outcomes.map((outcome) => outcome.outcome)).toEqual(['matched', 'uploaded'])
    expect(uploads).toEqual([])
    expect(resolutions.size).toBe(0)
  })

  it('leaves unmatched rows alone without uploads', async () => {
    const { dependencies, uploads, resolutions } = await world()
    const outcomes = await Effect.runPromise(backfillNetAssets(rows.slice(1, 2), dependencies, { upload: false }))
    expect(outcomes).toEqual([{ id: rows[1]!.id, outcome: 'unmatched' }])
    expect(uploads).toEqual([])
    expect(resolutions.size).toBe(0)
  })

  it('resolves nothing unless the CDN serves exactly the uploaded bytes', async () => {
    const { dependencies, resolutions } = await world({ cdnServesUploads: false })
    const [outcome] = await Effect.runPromise(backfillNetAssets(rows.slice(1, 2), dependencies))
    expect(outcome).toEqual({ id: rows[1]!.id, outcome: 'failed', reason: expect.stringContaining('CDN') })
    expect(resolutions.size).toBe(0)

    // an object already at the path (never overwritten) that is not this image
    const other = await world()
    other.bucket.set(`assetbundle/net-icon/${rows[1]!.id}.png`, new Uint8Array([1, 2, 3]))
    const [kept] = await Effect.runPromise(backfillNetAssets(rows.slice(1, 2), other.dependencies))
    expect(kept?.outcome).toBe('failed')
    expect(other.bucket.get(`assetbundle/net-icon/${rows[1]!.id}.png`)).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('keeps a resolution someone else recorded first', async () => {
    const { dependencies, resolutions } = await world()
    resolutions.set(rows[0]!.id, { cdnPath: 'assetbundle/icon/ui_icon_000001.png', resolvedBy: 'manual' })
    const [outcome] = await Effect.runPromise(backfillNetAssets(rows.slice(0, 1), dependencies))
    expect(outcome).toEqual({ id: rows[0]!.id, outcome: 'raced' })
    expect(resolutions.get(rows[0]!.id)?.resolvedBy).toBe('manual')
  })
})

describe('assets remote guard', () => {
  it('accepts only the dxrating-assets bucket at its root', () => {
    expect(assertAssetsRemote('galvinr2:dxrating-assets')).toBe('galvinr2:dxrating-assets')
    expect(assertAssetsRemote('galvinr2:dxrating-assets/')).toBe('galvinr2:dxrating-assets')
    for (const remote of [
      'galvinr2:other-bucket',
      'galvinr2:dxrating-assets/assetbundle',
      'dxrating-assets',
      '/tmp/x',
    ]) {
      expect(() => assertAssetsRemote(remote)).toThrow(/only <remote>:dxrating-assets/)
    }
  })
})