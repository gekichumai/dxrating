import { Data, Effect, Option } from 'effect'
import type { NetAssetKind } from '../../lib/functions/parsePlayerProfile'
import { shortlist, type NetAssetIndex } from './asset-index'
import { comparePictures, fingerprint, isSamePicture, type PictureComparison } from './fingerprint'

export class NetAssetImageError extends Data.TaggedError('NetAssetImageError')<{
  readonly operation: string
  readonly cause: unknown
}> {
  get message() {
    return this.cause instanceof Error ? this.cause.message : this.operation + ' failed'
  }
}

const decode = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new NetAssetImageError({ operation, cause }) })

export interface NetImageMatch {
  /** The matched object's path in the `dxrating-assets` bucket */
  readonly path: string
  readonly comparison: PictureComparison
}

/**
 * The hosted asset a maimai NET image shows, or undefined when none is the same picture. `loadAsset` reads a
 * shortlisted asset at full size (from the CDN, or the local export in the operator script) and answers undefined for
 * one it cannot read, which is skipped. Among several that pass, the closest wins. Fails only when the NET image
 * itself cannot be decoded.
 */
export const matchNetImage = <R>(
  index: NetAssetIndex,
  kind: NetAssetKind,
  netImage: Uint8Array,
  loadAsset: (path: string) => Effect.Effect<Uint8Array | undefined, never, R>,
) =>
  Effect.gen(function* () {
    const print = yield* decode('fingerprint maimai NET image', () => fingerprint(netImage, kind))
    let best: NetImageMatch | undefined
    for (const candidate of shortlist(index, kind, print)) {
      const asset = yield* loadAsset(candidate.path)
      if (!asset) continue
      const comparison = yield* decode('compare maimai NET image', () => comparePictures(netImage, asset)).pipe(
        Effect.option,
      )
      if (Option.isNone(comparison) || !isSamePicture(comparison.value)) continue
      const { value } = comparison
      if (
        !best ||
        value.farPixels < best.comparison.farPixels ||
        (value.farPixels === best.comparison.farPixels && value.mean < best.comparison.mean)
      ) {
        best = { path: candidate.path, comparison: value }
      }
    }
    return best
  })