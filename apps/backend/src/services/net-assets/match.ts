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

/** Why a shortlisted hosted asset could not be compared: its read timed out, or it failed or did not decode */
export type HostedAssetMiss = 'timeout' | 'unreadable'

/**
 * What comparing a NET image with the index found. `no-candidate` and `no-match` are final for this index (the
 * picture is not one we host, or is newer than the export the index was built from); `incomplete` is not: a
 * shortlisted asset could not be read, so the picture may still be one of them.
 */
export type NetImageMatchResult =
  | { readonly kind: 'matched'; readonly match: NetImageMatch }
  | { readonly kind: 'no-candidate' }
  | { readonly kind: 'no-match'; readonly compared: number }
  | { readonly kind: 'incomplete'; readonly reason: HostedAssetMiss; readonly compared: number }

/**
 * Compares a maimai NET image with the indexed assets close to it. `loadAsset` reads a shortlisted asset at full size
 * (from the CDN, or the local export in the operator script) and answers undefined or a {@link HostedAssetMiss} for
 * one it cannot read. Among several that pass, the closest wins. Fails only when the NET image itself cannot be
 * decoded.
 */
export const compareNetImage = <R>(
  index: NetAssetIndex,
  kind: NetAssetKind,
  netImage: Uint8Array,
  loadAsset: (path: string) => Effect.Effect<Uint8Array | HostedAssetMiss | undefined, never, R>,
) =>
  Effect.gen(function* () {
    const print = yield* decode('fingerprint maimai NET image', () => fingerprint(netImage, kind))
    const candidates = shortlist(index, kind, print)
    if (candidates.length === 0) return { kind: 'no-candidate' } satisfies NetImageMatchResult
    let best: NetImageMatch | undefined
    let compared = 0
    let miss: HostedAssetMiss | undefined
    for (const candidate of candidates) {
      const asset = yield* loadAsset(candidate.path)
      if (!(asset instanceof Uint8Array)) {
        // a timeout says more about why than an unreadable asset: keep it once seen
        miss = miss === 'timeout' ? miss : (asset ?? 'unreadable')
        continue
      }
      const comparison = yield* decode('compare maimai NET image', () => comparePictures(netImage, asset)).pipe(
        Effect.option,
      )
      if (Option.isNone(comparison)) {
        miss ??= 'unreadable'
        continue
      }
      compared += 1
      if (!isSamePicture(comparison.value)) continue
      const { value } = comparison
      if (
        !best ||
        value.farPixels < best.comparison.farPixels ||
        (value.farPixels === best.comparison.farPixels && value.mean < best.comparison.mean)
      ) {
        best = { path: candidate.path, comparison: value }
      }
    }
    const result: NetImageMatchResult = best
      ? { kind: 'matched', match: best }
      : miss
        ? { kind: 'incomplete', reason: miss, compared }
        : { kind: 'no-match', compared }
    return result
  })

/**
 * The hosted asset a maimai NET image shows, or undefined when none is the same picture or none could be read
 * ({@link compareNetImage} tells those apart). Fails only when the NET image itself cannot be decoded.
 */
export const matchNetImage = <R>(
  index: NetAssetIndex,
  kind: NetAssetKind,
  netImage: Uint8Array,
  loadAsset: (path: string) => Effect.Effect<Uint8Array | HostedAssetMiss | undefined, never, R>,
) =>
  compareNetImage(index, kind, netImage, loadAsset).pipe(
    Effect.map((result) => (result.kind === 'matched' ? result.match : undefined)),
  )