/**
 * The player profile a NET import answers with (meta#88): name, title, and the CDN URLs of the icon and nameplate.
 * Best effort and bounded: a NET page, an image, the CDN or the database failing leaves fields out and never fails the
 * import. The pages get {@link PLAYER_PROFILE_PAGES_TIMEOUT}; resolving the pictures gets
 * {@link PLAYER_PROFILE_ASSETS_TIMEOUT} on its own, so a slow first match only drops the pictures, never the name and
 * title already read (and hands its match attempt back for the next import). At most 10 s in all, on top of the
 * records, which matters to the iOS background refresh's budget.
 *
 * Every import also says what happened ({@link PlayerProfileReport}), for telemetry only (gekichumai/dxrating-ios#245:
 * nobody could tell from production why an icon was missing).
 */
import { Duration, Effect } from 'effect'
import type { NetPlayerProfile, NetRequestError } from '../../lib/functions/client'
import type { NetAssetKind, NetAssetReference } from '../../lib/functions/parsePlayerProfile'
import { reportFailure } from '../../lib/functions/sentry'
import { fetchAssetEffect } from '../functions/oneshot-renderer/assetFetcher'
import { shippedNetAssetIndex } from './asset-index'
import type { HostedAssetMiss } from './match'
import { resolveNetAssetOutcome, type NetAssetOutcome, type NetAssetResolver } from './vocabulary'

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
/**
 * One hosted asset read while matching; one that takes longer counts as a `timeout` and the match is tried again
 * soon. The CDN (shama.dxrating.net) is not cached at the edge, so a cold read is a trip to the bucket: 0.3 to 0.7 s
 * from Tokyo, more on a bad day. 3.5 s leaves the usual shortlist of one asset room within the 5 s of the step.
 */
export const HOSTED_ASSET_TIMEOUT = Duration.millis(3500)

/** What maimai NET shows, read through the import's own NET session */
export interface PlayerProfileSource<R> {
  /** The profile pages, read once when the effect runs */
  readonly pages: Effect.Effect<NetPlayerProfile, never, R>
  readonly fetchImageEffect: (asset: NetAssetReference) => Effect.Effect<Uint8Array, NetRequestError, R>
}

/** Per picture: `not-seen` when the page showed none, else what resolving it came to */
export type NetAssetReport = 'not-seen' | NetAssetOutcome

/**
 * What one import's profile step did (telemetry only): whether the pages gave anything (`empty`: nothing parsed, or
 * the page failed; `timeout`: no answer in time; `error`: something unexpected), and each picture's outcome.
 */
export interface PlayerProfileReport {
  readonly page: 'read' | 'empty' | 'timeout' | 'error'
  readonly name: boolean
  readonly title: boolean
  readonly icon: NetAssetReport
  readonly plate: NetAssetReport
  /** The export the shipped index was built from, to tell an icon newer than the index */
  readonly index: string
}

export interface PlayerProfileResult {
  readonly profile?: PlayerProfileOutput
  readonly report: PlayerProfileReport
}

const nothing = Effect.sync((): undefined => undefined)

const resultOf = (report: PlayerProfileReport, profile?: PlayerProfileOutput): PlayerProfileResult =>
  profile && Object.keys(profile).length > 0 ? { profile, report } : { report }

/** Hosted assets through the renderer's asset loader: its disk cache, else the CDN */
export const loadHostedAssetEffect = (path: string) =>
  fetchAssetEffect(path).pipe(
    Effect.map((buffer): Uint8Array | HostedAssetMiss => new Uint8Array(buffer)),
    Effect.timeoutOrElse({ duration: HOSTED_ASSET_TIMEOUT, orElse: () => Effect.succeed('timeout' as const) }),
    Effect.orElseSucceed((): HostedAssetMiss => 'unreadable'),
  )

/** The profile and what happened; never fails */
export const playerProfileWithReportEffect = <R>(
  source: PlayerProfileSource<R>,
  resolver: Partial<NetAssetResolver<R>> = {},
) => {
  const index = resolver.index ?? shippedNetAssetIndex()
  const emptyReport: PlayerProfileReport = {
    page: 'error',
    name: false,
    title: false,
    icon: 'not-seen',
    plate: 'not-seen',
    index: index.source,
  }
  return Effect.gen(function* () {
    const profile = yield* source.pages.pipe(
      Effect.timeoutOrElse({ duration: PLAYER_PROFILE_PAGES_TIMEOUT, orElse: () => nothing }),
    )
    if (!profile) return resultOf({ ...emptyReport, page: 'timeout' })
    const resolve = (kind: NetAssetKind, asset: NetAssetReference | undefined) =>
      asset
        ? resolveNetAssetOutcome(asset, {
            index,
            loadNetImage: resolver.loadNetImage ?? source.fetchImageEffect,
            loadHostedAsset: resolver.loadHostedAsset ?? loadHostedAssetEffect,
          }).pipe(
            // A database error (a missing table, a lost connection): the import goes on, Sentry hears of it
            Effect.catch((error) =>
              Effect.sync(() => {
                reportFailure(error, {
                  level: 'warning',
                  tags: { component: 'net-assets', 'net_asset.kind': kind },
                })
                return { outcome: 'error' as const }
              }),
            ),
          )
        : Effect.succeed({ outcome: 'not-seen' as const })
    const [icon, plate] = yield* Effect.all([resolve('icon', profile.icon), resolve('plate', profile.plate)], {
      concurrency: 2,
    }).pipe(
      Effect.timeoutOrElse({
        duration: PLAYER_PROFILE_ASSETS_TIMEOUT,
        orElse: () =>
          Effect.succeed([
            { outcome: profile.icon ? ('timeout' as const) : ('not-seen' as const) },
            { outcome: profile.plate ? ('timeout' as const) : ('not-seen' as const) },
          ] as const),
      }),
    )
    const iconUrl = 'url' in icon ? icon.url : undefined
    const nameplateUrl = 'url' in plate ? plate.url : undefined
    const output: PlayerProfileOutput = {
      ...(profile.name ? { name: profile.name } : {}),
      ...(profile.title ? { title: { ...profile.title } } : {}),
      ...(iconUrl ? { iconUrl } : {}),
      ...(nameplateUrl ? { nameplateUrl } : {}),
    }
    const report: PlayerProfileReport = {
      page: profile.name || profile.title || profile.icon || profile.plate ? 'read' : 'empty',
      name: Boolean(profile.name),
      title: Boolean(profile.title),
      icon: icon.outcome,
      plate: plate.outcome,
      index: index.source,
    }
    return resultOf(report, output)
  }).pipe(Effect.catchCause(() => Effect.succeed(resultOf(emptyReport))))
}

/** The `playerProfile` of a NET import answer, or undefined when there is nothing to say; never fails */
export const playerProfileEffect = <R>(source: PlayerProfileSource<R>, resolver: Partial<NetAssetResolver<R>> = {}) =>
  playerProfileWithReportEffect(source, resolver).pipe(Effect.map((result) => result.profile))