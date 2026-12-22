import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import { asServedByNet, syntheticIcon, syntheticPlate } from '../../test/net-profile-fixtures'
import {
  assetPath,
  decodeNetAssetIndex,
  packIndexEntries,
  shippedNetAssetIndex,
  shortlist,
  type NetAssetIndex,
} from './asset-index'
import { comparePictures, fingerprint, isSamePicture } from './fingerprint'
import { compareNetImage, matchNetImage, type HostedAssetMiss } from './match'

/** Synthetic hosted assets: icons 1-6 (5 and 6 differ only by a 6 px badge), plates 1-3 */
const hosted = async () => {
  const assets = new Map<string, Buffer>()
  for (const seed of [1, 2, 3, 4, 5]) assets.set(assetPath('icon', seed), await syntheticIcon(seed))
  assets.set(assetPath('icon', 6), await syntheticIcon(5, { badge: true }))
  for (const seed of [1, 2, 3]) assets.set(assetPath('plate', seed), await syntheticPlate(seed))
  const entries = async (kind: 'icon' | 'plate', numbers: number[]) =>
    Promise.all(numbers.map(async (n) => [n, await fingerprint(assets.get(assetPath(kind, n))!, kind)] as const))
  const index: NetAssetIndex = decodeNetAssetIndex({
    source: 'synthetic',
    icon: packIndexEntries('icon', await entries('icon', [1, 2, 3, 4, 5, 6])),
    plate: packIndexEntries('plate', await entries('plate', [1, 2, 3])),
  })
  const loads: string[] = []
  const load = (path: string) =>
    Effect.sync(() => {
      loads.push(path)
      const asset = assets.get(path)
      return asset ? new Uint8Array(asset) : undefined
    })
  return { assets, index, load, loads }
}

describe('NET asset matching', () => {
  it('finds the hosted icon a re-encoded NET icon shows', async () => {
    const { index, load } = await hosted()
    const net = await asServedByNet(await syntheticIcon(3))
    const match = await Effect.runPromise(matchNetImage(index, 'icon', net, load))
    expect(match?.path).toBe('assetbundle/icon/ui_icon_000003.png')
  })

  it('tells apart two icons that differ only in a small badge', async () => {
    const { index, load, loads } = await hosted()
    const plain = await Effect.runPromise(
      matchNetImage(index, 'icon', await asServedByNet(await syntheticIcon(5)), load),
    )
    const badged = await Effect.runPromise(
      matchNetImage(index, 'icon', await asServedByNet(await syntheticIcon(5, { badge: true })), load),
    )
    expect(plain?.path).toBe('assetbundle/icon/ui_icon_000005.png')
    expect(badged?.path).toBe('assetbundle/icon/ui_icon_000006.png')
    // the coarse fingerprint cannot tell them apart: both were compared at full size
    expect(loads).toEqual(
      expect.arrayContaining(['assetbundle/icon/ui_icon_000005.png', 'assetbundle/icon/ui_icon_000006.png']),
    )
  })

  it('matches nameplates, scaled from another size', async () => {
    const { index, load } = await hosted()
    const scaled = await (
      await import('sharp')
    )
      .default(await syntheticPlate(2))
      .resize(1440, 232)
      .png()
      .toBuffer()
      // maimai NET re-encodes the picture at the size it serves
      .then(asServedByNet)
    const match = await Effect.runPromise(matchNetImage(index, 'plate', scaled, load))
    expect(match?.path).toBe('assetbundle/nameplate/ui_plate_000002.png')
  })

  it('answers nothing for a picture we do not host, or a hosted asset it cannot read', async () => {
    const { index, load } = await hosted()
    expect(await Effect.runPromise(matchNetImage(index, 'icon', await syntheticIcon(40), load))).toBe(undefined)
    const unreadable = () => Effect.sync((): Uint8Array | undefined => undefined)
    expect(await Effect.runPromise(matchNetImage(index, 'icon', await syntheticIcon(3), unreadable))).toBe(undefined)
  })

  it('tells "nothing close", "compared and none the same" and "could not read a candidate" apart', async () => {
    const { index, load } = await hosted()
    const compare = (
      net: Uint8Array,
      loader: (path: string) => Effect.Effect<Uint8Array | HostedAssetMiss | undefined>,
    ) => Effect.runPromise(compareNetImage(index, 'icon', net, loader))
    // a picture we do not host and that nothing in the index is close to (an icon newer than the export)
    expect(await compare(await syntheticIcon(40), load)).toEqual({ kind: 'no-candidate' })
    const net = await asServedByNet(await syntheticIcon(3))
    // close assets, read and compared, none the same picture
    const other = () => Effect.promise(async () => new Uint8Array(await syntheticIcon(4)))
    expect(await compare(net, other)).toMatchObject({ kind: 'no-match' })
    // a close asset that could not be read: the answer is not final
    expect(await compare(net, () => Effect.sync((): Uint8Array | undefined => undefined))).toEqual({
      kind: 'incomplete',
      reason: 'unreadable',
      compared: 0,
    })
    expect(await compare(net, () => Effect.succeed('timeout' as const))).toEqual({
      kind: 'incomplete',
      reason: 'timeout',
      compared: 0,
    })
    expect(await compare(net, () => Effect.succeed(new TextEncoder().encode('<html>')))).toMatchObject({
      kind: 'incomplete',
      reason: 'unreadable',
    })
    expect(await compare(net, load)).toMatchObject({
      kind: 'matched',
      match: { path: 'assetbundle/icon/ui_icon_000003.png' },
    })
  })

  it('fails on bytes that are not an image', async () => {
    const { index, load } = await hosted()
    const exit = await Effect.runPromiseExit(matchNetImage(index, 'icon', new TextEncoder().encode('<html>'), load))
    expect(Exit.isFailure(exit)).toBe(true)
  })

  it('counts a re-encode as the same picture and a different asset as another', async () => {
    const original = await syntheticIcon(9)
    expect(isSamePicture(await comparePictures(await asServedByNet(original), original))).toBe(true)
    expect(isSamePicture(await comparePictures(await syntheticIcon(9, { badge: true }), original))).toBe(false)
    expect(isSamePicture(await comparePictures(await syntheticIcon(10), original))).toBe(false)
  })
})

describe('shipped NET asset index', () => {
  it('decodes into hosted object paths with full-length fingerprints', () => {
    const index = shippedNetAssetIndex()
    expect(index.source).toMatch(/^SDEZ /)
    expect(index.entries.icon.length).toBeGreaterThan(1000)
    expect(index.entries.plate.length).toBeGreaterThan(400)
    for (const asset of index.entries.icon) {
      expect(asset.path).toMatch(/^assetbundle\/icon\/ui_icon_\d{6}\.png$/)
      expect(asset.fingerprint).toHaveLength(8 * 8 * 3)
    }
    for (const asset of index.entries.plate) {
      expect(asset.path).toMatch(/^assetbundle\/nameplate\/ui_plate_\d{6}\.png$/)
      expect(asset.fingerprint).toHaveLength(24 * 4 * 3)
    }
    expect(new Set(index.entries.icon.map((asset) => asset.path)).size).toBe(index.entries.icon.length)
  })

  it('shortlists only close fingerprints, nearest first', async () => {
    const { index } = await hosted()
    const near = shortlist(index, 'icon', await fingerprint(await syntheticIcon(5), 'icon'))
    expect(near[0]?.path).toMatch(/ui_icon_00000[56]\.png$/)
    expect(near.length).toBeLessThanOrEqual(8)
    expect(shortlist(index, 'icon', new Uint8Array(192).fill(0))).toEqual([])
  })
})