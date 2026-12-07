import type { SupportedLocale } from '@gekichumai/api-contract'
import { Clock, Effect } from 'effect'
import { holdCredentials } from '../../../lib/credential-hygiene'
import { withMaimaiNETClient, type AuthParams, type StateUpdateCallback } from '../../../lib/functions/client'
import { Sentry } from '../../../lib/functions/sentry'
import { playerProfileWithReportEffect, type PlayerProfileOutput } from '../../net-assets/player-profile'
import { maintenanceOfUnreachable, netImportFailure } from './answer'
import { attachPlaylogDetailsEffect } from './playlog-details'
import {
  recordNetFailure,
  recordNetSuccess,
  recordPlayerProfile,
  recordPlaylogDetails,
  type NetRoute,
} from './telemetry'

/** A legacy route's import: the recent plays and the music records */
export interface NetRecordsPlan {
  readonly kind: 'records'
  readonly route: Exclude<NetRoute, 'server_import'>
  /** meta#90: each new play's detail page after the recent page (best effort) */
  readonly playlogDetails?: { readonly after: Date | null }
}

/** A cloud save job's import (design §6.2, §7.1): strict pages, the friend code page and the music records */
export interface NetServerPlan {
  readonly kind: 'server'
  /** meta#121: also fetch recent plays and best-effort playlog detail pages after this instant */
  readonly recentPlaylogs?: { readonly after: Date | null }
}

export type NetImportPlan = NetRecordsPlan | NetServerPlan

export interface NetImportOptions {
  /** The request's language, for the answer's sentence (`detectRequestLocale`); English when null */
  readonly locale?: SupportedLocale | null
  readonly onProgress?: StateUpdateCallback
}

type NetClient = Parameters<Parameters<typeof withMaimaiNETClient>[1]>[0]

const runWith = <
  A extends { readonly musicRecords: readonly unknown[]; readonly recentRecords?: readonly unknown[] },
  E,
  R,
>(
  region: 'jp' | 'intl',
  auth: AuthParams,
  route: NetRoute,
  options: NetImportOptions,
  pages: (client: NetClient) => Effect.Effect<A, E, R>,
  clientOptions?: { readonly strictPages?: boolean },
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => holdCredentials([auth.id, auth.password])),
    () =>
      Effect.gen(function* () {
        const startedAt = yield* Clock.currentTimeMillis
        const result = yield* withMaimaiNETClient(
          region,
          (client) =>
            Effect.gen(function* () {
              yield* Effect.sync(() =>
                Sentry.addBreadcrumb({ message: 'Attempting login to MaimaiNET', category: 'auth', data: { region } }),
              )
              yield* client.loginEffect(auth)
              const records = yield* pages(client)
              const { profile, report } = yield* playerProfileWithReportEffect({
                pages: client.fetchPlayerProfileEffect(),
                fetchImageEffect: client.fetchImageEffect,
              })
              yield* Effect.sync(() => recordPlayerProfile(region, route, report))
              const imported: A & { readonly playerProfile?: PlayerProfileOutput } = profile
                ? { ...records, playerProfile: profile }
                : records
              return imported
            }),
          options.onProgress,
          clientOptions,
        )
        const finishedAt = yield* Clock.currentTimeMillis
        yield* Effect.sync(() =>
          recordNetSuccess(region, route, {
            durationMs: finishedAt - startedAt,
            recent: result.recentRecords?.length,
            music: result.musicRecords.length,
          }),
        )
        return result
      }).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            const now = new Date(yield* Clock.currentTimeMillis)
            // no answer inside the server's daily maintenance is that maintenance, for the telemetry too
            const failure = maintenanceOfUnreachable(error, region, now)
            yield* Effect.sync(() => recordNetFailure(region, route, failure))
            return yield* Effect.fail(netImportFailure(failure, { region, now, locale: options.locale ?? null }))
          }),
        ),
      ),
    (release) => Effect.sync(release),
  )

const importRecords = (region: 'jp' | 'intl', auth: AuthParams, plan: NetRecordsPlan, options: NetImportOptions) =>
  runWith(region, auth, plan.route, options, (client) => {
    const { playlogDetails } = plan
    const recent = playlogDetails
      ? client.fetchRecentPlaysEffect().pipe(
          Effect.flatMap((plays) => attachPlaylogDetailsEffect(client, plays, { after: playlogDetails.after })),
          Effect.tap((outcome) => Effect.sync(() => recordPlaylogDetails(region, plan.route, outcome))),
          Effect.map((outcome) => outcome.records),
        )
      : client.fetchRecentRecordsEffect()
    // A streamed import reports its pages in order; otherwise both run at once
    return Effect.all([recent, client.fetchMusicRecordsEffect()], {
      concurrency: options.onProgress ? 1 : 'unbounded',
    }).pipe(Effect.map(([recentRecords, musicRecords]) => ({ recentRecords, musicRecords })))
  })

const importForServer = (region: 'jp' | 'intl', auth: AuthParams, plan: NetServerPlan, options: NetImportOptions) =>
  runWith(
    region,
    auth,
    'server_import',
    options,
    (client) =>
      Effect.gen(function* () {
        const friendCode = yield* client.fetchFriendCodeEffect()
        const musicRecords = yield* client.fetchMusicRecordsEffect()
        // Recent plays and playlog details are best effort: never fail the server import if recent/detail pages fail.
        const recentRecords = plan.recentPlaylogs
          ? yield* client.fetchRecentPlaysEffect().pipe(
              Effect.timeout('15 seconds'),
              Effect.flatMap((plays) =>
                attachPlaylogDetailsEffect(client, plays, { after: plan.recentPlaylogs!.after }),
              ),
              Effect.tap((outcome) => Effect.sync(() => recordPlaylogDetails(region, 'server_import', outcome))),
              Effect.map((outcome) => outcome.records),
              Effect.orElseSucceed(() => undefined),
            )
          : undefined
        return recentRecords ? { friendCode, musicRecords, recentRecords } : { friendCode, musicRecords }
      }),
    // anything but a 200 fails the job, which then writes nothing
    { strictPages: true },
  )

/**
 * The one way to run a maimai NET import. Every route (`POST /io/import/maimai-net`, the SSE and JSON functions, the
 * cloud save server job) calls it and only renders what it returns, so none can leave out what the others do (#706:
 * one route answered maimai NET's failures with a bare 500; #709: one route answered no player profile).
 *
 * It holds the credentials for log scrubbing, logs in, reads the plan's pages, then the player profile (after the
 * records, so it can never disturb them; bounded, never failing the import: meta#88), and records the telemetry
 * (`net_fetch.*`, `net_profile.*`). A failure of maimai NET fails with a `NetImportFailure` whose `answer` every route
 * sends (answer.ts); any other failure is left as it is.
 */
export function runNetImport(
  region: 'jp' | 'intl',
  auth: AuthParams,
  plan: NetRecordsPlan,
  options?: NetImportOptions,
): ReturnType<typeof importRecords>
export function runNetImport(
  region: 'jp' | 'intl',
  auth: AuthParams,
  plan: NetServerPlan,
  options?: NetImportOptions,
): ReturnType<typeof importForServer>
export function runNetImport(
  region: 'jp' | 'intl',
  auth: AuthParams,
  plan: NetImportPlan,
  options: NetImportOptions = {},
) {
  return plan.kind === 'server'
    ? importForServer(region, auth, plan, options)
    : importRecords(region, auth, plan, options)
}