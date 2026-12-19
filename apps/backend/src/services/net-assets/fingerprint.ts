/**
 * Telling which of our game assets a maimai NET icon or nameplate is (meta#88), in two steps:
 *
 * 1. A coarse fingerprint (the picture shrunk to a few RGB cells over grey) shortlists the closest assets of the index.
 *    It is small enough to ship as seed data, but too coarse to tell apart variants that differ in a few pixels
 *    (a digit, a small badge).
 * 2. Each shortlisted asset is compared with the NET image at full size. maimai NET re-encodes its images, which moves
 *    many pixels a little and none a lot; two different assets always differ a lot somewhere. So two pictures are the
 *    same when almost no pixel is far apart.
 *
 * Measured on SDEZ 1.70.00: a NET icon against its asset had 0 pixels further apart than 48 (mean 2.3); the closest
 * distinct icons had 12 or more, distinct nameplates 200 or more.
 */
import sharp from 'sharp'
import type { NetAssetKind } from '../../lib/functions/parsePlayerProfile'

/** The fingerprint grid of each kind, close to the asset's aspect ratio (icons are square, nameplates 720 × 116) */
export const FINGERPRINT_GRID: Record<NetAssetKind, { readonly width: number; readonly height: number }> = {
  icon: { width: 8, height: 8 },
  plate: { width: 24, height: 4 },
}

export const fingerprintLength = (kind: NetAssetKind) =>
  FINGERPRINT_GRID[kind].width * FINGERPRINT_GRID[kind].height * 3

const GREY = { r: 128, g: 128, b: 128 }

/** The picture shrunk to the kind's grid, as RGB bytes over grey (so transparent corners compare equal) */
export async function fingerprint(image: Uint8Array, kind: NetAssetKind): Promise<Uint8Array> {
  const { width, height } = FINGERPRINT_GRID[kind]
  const raw = await sharp(image)
    .flatten({ background: GREY })
    .resize(width, height, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer()
  return new Uint8Array(raw)
}

/** The mean absolute difference of two fingerprints, 0 (same) to 255 */
export function fingerprintDistance(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length || a.length === 0) return 255
  let sum = 0
  for (let index = 0; index < a.length; index++) sum += Math.abs(a[index]! - b[index]!)
  return sum / a.length
}

export interface PictureComparison {
  /** Pixels whose colour or alpha is further apart than {@link FAR_APART} */
  readonly farPixels: number
  readonly pixels: number
  /** The mean of the per-pixel difference, 0 to 255 */
  readonly mean: number
}

/** How far apart a pixel must be to count as different rather than re-encoded */
export const FAR_APART = 48

/**
 * Compares two pictures pixel by pixel at the asset's size (the NET image is scaled to it when they differ). Colours
 * are weighed by their alpha, so what is invisible in both never counts.
 */
export async function comparePictures(netImage: Uint8Array, asset: Uint8Array): Promise<PictureComparison> {
  const assetImage = sharp(asset).ensureAlpha()
  const { width, height } = await assetImage.metadata()
  if (!width || !height) throw new Error('asset image has no size')
  const [a, b] = await Promise.all([
    sharp(netImage).ensureAlpha().resize(width, height, { fit: 'fill' }).raw().toBuffer(),
    assetImage.raw().toBuffer(),
  ])
  const pixels = width * height
  let farPixels = 0
  let sum = 0
  for (let pixel = 0; pixel < pixels; pixel++) {
    const offset = pixel * 4
    const alphaA = a[offset + 3]!
    const alphaB = b[offset + 3]!
    let difference = Math.abs(alphaA - alphaB)
    for (let channel = 0; channel < 3; channel++) {
      const colourA = (a[offset + channel]! * alphaA) / 255
      const colourB = (b[offset + channel]! * alphaB) / 255
      difference = Math.max(difference, Math.abs(colourA - colourB))
    }
    sum += difference
    if (difference > FAR_APART) farPixels++
  }
  return { farPixels, pixels, mean: sum / pixels }
}

/**
 * Whether a comparison says the two are the same asset: at most 1 pixel in 4000 far apart (4 of an icon's 16384) and
 * a small mean difference.
 */
export const isSamePicture = (comparison: PictureComparison) =>
  comparison.farPixels <= Math.max(1, Math.ceil(comparison.pixels / 4000)) && comparison.mean <= 6