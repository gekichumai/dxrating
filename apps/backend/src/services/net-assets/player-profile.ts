/**
 * The player profile a NET import answers with (meta#88): name, title, and the CDN URLs of the icon and nameplate.
 * Best effort and bounded: a NET page, an image, the CDN or the database failing leaves fields out and never fails the
 * import. The pages get {@link PLAYER_PROFILE_PAGES_TIMEOUT}; resolving the pictures gets
 * {@link PLAYER_PROFILE_ASSETS_TIMEOUT} on its own, so a slow first match only drops the pictures, never the name and
 * title already read (and hands its match attempt back for the next import). At most 10 s in all, on top of the
 * records, which matters to the iOS background refresh's budget.
 */
import { Duration, Effect } from 'effect'
import type { NetPlayerProfile, NetRequestError } from '../../lib/functions/client'
import type { NetAssetReference } from '../../lib/functions/parsePlayerProfile'
import { fetchAssetEffect } from '../functions/oneshot-renderer/assetFetcher'
import { shippedNetAssetIndex } from './asset-index'
import { resolveNetAsset, type NetAssetResolver } from './vocabulary'

/** The `playerProfile` of a NET import answer; every field is optional */
export interface PlayerProfileOutput {
  name?: string
  title?: { text: string; rarity?: string }
  iconUrl?: string
  nameplateUrl?: string
}

/** Reading the profile pages (one NET page, none for JP, whose login already read the home page) */
export const PLAYER_PROFILE_PAGES_TIMEOUT = Duration.seconds(5)
/** Resolving the icon and nameplate: a table read, or on a first sighting the NET image and a few CDN assets */
export const PLAYER_PROFILE_ASSETS_TIMEOUT = Duration.seconds(5)
/** One hosted asset read while matching; one that takes longer is skipped as unreadable */
const HOSTED_ASSET_TIMEOUT = Duration.seconds(2)

/** What maimai NET shows, read through the import's own NET session */
export interface PlayerProfileSource<R> {
  /** The profile pages, read once when the effect runs */
  readonly pages: Effect.Effect<NetPlayerProfile, never, R>
  readonly fetchImageEffect: (asset: NetAssetReference) => Effect.Effect<Uint8Array, NetRequestError, R>
}

const nothing = Effect.sync((): undefined => undefined)

/** Hosted assets through the renderer's asset loader: its disk cache, else the CDN */
export const loadHostedAssetEffect = (path: string) =>
  fetchAssetEffect(path).pipe(
    Effect.map((buffer): Uint8Array | undefined => new Uint8Array(buffer)),
    Effect.timeoutOrElse({ duration: HOSTED_ASSET_TIMEOUT, orElse: () => nothing }),
    Effect.orElseSucceed(() => undefined),
  )

export const playerProfileEffect = <R>(source: PlayerProfileSource<R>, resolver: Partial<NetAssetResolver<R>> = {}) =>
  Effect.gen(function* () {
    const profile = yield* source.pages.pipe(
      Effect.timeoutOrElse({ duration: PLAYER_PROFILE_PAGES_TIMEOUT, orElse: () => Effect.succeed(undefined) }),
    )
    if (!profile) return undefined
    const resolve = (asset: NetAssetReference | undefined) =>
      asset
        ? resolveNetAsset(asset, {
            index: resolver.index ?? shippedNetAssetIndex(),
            loadNetImage: resolver.loadNetImage ?? source.fetchImageEffect,
            loadHostedAsset: resolver.loadHostedAsset ?? loadHostedAssetEffect,
          }).pipe(Effect.orElseSucceed(() => undefined))
        : nothing
    const [iconUrl, nameplateUrl] = yield* Effect.all([resolve(profile.icon), resolve(profile.plate)], {
      concurrency: 2,
    }).pipe(
      Effect.timeoutOrElse({
        duration: PLAYER_PROFILE_ASSETS_TIMEOUT,
        orElse: () => Effect.succeed([undefined, undefined] as const),
      }),
    )
    const output: PlayerProfileOutput = {
      ...(profile.name ? { name: profile.name } : {}),
      ...(profile.title ? { title: { ...profile.title } } : {}),
      ...(iconUrl ? { iconUrl } : {}),
      ...(nameplateUrl ? { nameplateUrl } : {}),
    }
    return Object.keys(output).length > 0 ? output : undefined
  }).pipe(Effect.catchCause(() => nothing))