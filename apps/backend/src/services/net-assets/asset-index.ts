/**
 * The coarse fingerprints of the game's icons and nameplates that we host on the CDN (meta#88), generated offline from
 * a local game export by `scripts/net-assets/build-index.ts` and shipped as seed data (`asset-index.data.ts`).
 *
 * Each kind is packed as base64 of fixed-size records: the asset number (uint32, little endian), then its fingerprint.
 * Assets whose pixels are identical to a lower-numbered one are left out at build time, so a match is never ambiguous
 * between two copies of the same picture.
 */
import type { NetAssetKind } from '../../lib/functions/parsePlayerProfile'
import { NET_ASSET_INDEX_DATA } from './asset-index.data'
import { fingerprintDistance, fingerprintLength } from './fingerprint'

export interface PackedNetAssetIndex {
  /** The export the index was built from, e.g. `SDEZ 1.70.00` */
  readonly source: string
  readonly icon: string
  readonly plate: string
}

export interface IndexedAsset {
  /** The object's path in the `dxrating-assets` bucket */
  readonly path: string
  readonly fingerprint: Uint8Array
}

export interface NetAssetIndex {
  readonly source: string
  readonly entries: Readonly<Record<NetAssetKind, readonly IndexedAsset[]>>
}

/** Where the CDN keeps each kind; the same layout the game export was uploaded with */
export const assetPath = (kind: NetAssetKind, assetNumber: number) => {
  const padded = String(assetNumber).padStart(6, '0')
  return kind === 'icon' ? `assetbundle/icon/ui_icon_${padded}.png` : `assetbundle/nameplate/ui_plate_${padded}.png`
}

export function packIndexEntries(kind: NetAssetKind, entries: ReadonlyArray<readonly [number, Uint8Array]>): string {
  const length = fingerprintLength(kind)
  const buffer = Buffer.alloc(entries.length * (4 + length))
  entries.forEach(([assetNumber, fingerprint], index) => {
    if (fingerprint.length !== length) throw new Error(`fingerprint of ${kind} ${assetNumber} has the wrong length`)
    const offset = index * (4 + length)
    buffer.writeUInt32LE(assetNumber, offset)
    buffer.set(fingerprint, offset + 4)
  })
  return buffer.toString('base64')
}

const unpack = (kind: NetAssetKind, packed: string): IndexedAsset[] => {
  const length = fingerprintLength(kind)
  const buffer = Buffer.from(packed, 'base64')
  if (buffer.length % (4 + length) !== 0) throw new Error(`the ${kind} index is truncated`)
  const entries: IndexedAsset[] = []
  for (let offset = 0; offset < buffer.length; offset += 4 + length) {
    entries.push({
      path: assetPath(kind, buffer.readUInt32LE(offset)),
      fingerprint: new Uint8Array(buffer.subarray(offset + 4, offset + 4 + length)),
    })
  }
  return entries
}

export const decodeNetAssetIndex = (packed: PackedNetAssetIndex): NetAssetIndex => ({
  source: packed.source,
  entries: { icon: unpack('icon', packed.icon), plate: unpack('plate', packed.plate) },
})

let shipped: NetAssetIndex | undefined

/** The index shipped with this build, decoded on first use */
export const shippedNetAssetIndex = () => (shipped ??= decodeNetAssetIndex(NET_ASSET_INDEX_DATA))

/** How close a coarse fingerprint must be to be compared at full size; a re-encoded NET icon measured 0.2 */
export const SHORTLIST_DISTANCE = 12
/** The most assets compared at full size for one NET image (each is one CDN read on a cold cache) */
export const SHORTLIST_LIMIT = 8

/** The indexed assets closest to a fingerprint, nearest first */
export function shortlist(index: NetAssetIndex, kind: NetAssetKind, fingerprint: Uint8Array): IndexedAsset[] {
  return index.entries[kind]
    .map((asset) => ({ asset, distance: fingerprintDistance(asset.fingerprint, fingerprint) }))
    .filter(({ distance }) => distance <= SHORTLIST_DISTANCE)
    .sort((a, b) => a.distance - b.distance || a.asset.path.localeCompare(b.asset.path))
    .slice(0, SHORTLIST_LIMIT)
    .map(({ asset }) => asset)
}