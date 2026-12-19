/**
 * The NET asset vocabulary (`net_asset_vocabulary`, meta#88): what a maimai NET icon or nameplate file name resolves
 * to on our CDN. Only the CDN URL ever leaves this module. An import's own match points at the hosted game asset
 * (`assetbundle/icon/ui_icon_NNNNNN.png`), since the backend cannot write to the bucket; the operator script then
 * publishes it under our id (`assetbundle/net-<kind>/<id>.png`) and moves the row there. Clients treat the URL as
 * opaque, so the move needs nothing from them.
 */
import { randomBytes } from 'node:crypto'
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm'
import { Effect, Exit } from 'effect'
import { Database } from '../../db/index'
import { netAssetVocabulary } from '../../db/schema'
import type { NetRequestError } from '../../lib/functions/client'
import type { NetAssetReference } from '../../lib/functions/parsePlayerProfile'
import type { NetAssetIndex } from './asset-index'
import { compareNetImage, type HostedAssetMiss } from './match'

/** The public CDN in front of the `dxrating-assets` bucket */
export const NET_ASSET_CDN_ORIGIN = 'https://shama.dxrating.net'

export const netAssetCdnUrl = (cdnPath: string) => `${NET_ASSET_CDN_ORIGIN}/${cdnPath}`

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** Our own id of a NET asset: `dpa_` and 16 lowercase letters or digits (82 random bits) */
export function newNetAssetId(): string {
  let id = 'dpa_'
  // 252 is the largest multiple of 36 below 256: rejecting the rest keeps every character equally likely
  while (id.length < 20) {
    for (const byte of randomBytes(32)) {
      if (byte < 252 && id.length < 20) id += ID_ALPHABET[byte % 36]
    }
  }
  return id
}

/** Where the operator script publishes a NET asset under our own id: the matched hosted asset, else the NET image */
export const uploadedNetAssetPath = (kind: NetAssetReference['kind'], id: string) => `assetbundle/net-${kind}/${id}.png`

/** How long an import waits before trying again to match a file name that matched nothing */
export const MATCH_RETRY_INTERVAL = sql`interval '6 hours'`
/**
 * How long an import waits before trying again after a match it could not finish: the NET image or a shortlisted
 * hosted asset could not be read (a timeout, an error). Short, so one bad moment does not hide an icon for 6 hours.
 */
export const MATCH_FAILURE_RETRY_DELAY = sql`interval '2 minutes'`

/**
 * What became of one sighting, for telemetry (never stored): `cached` the table already knew it; `matched` this
 * import matched it; `no-candidate` nothing in the index is close (a picture newer than the index: the operator's
 * backfill resolves it); `no-match` compared every close asset and none is the same picture; `claimed-elsewhere`
 * another import is matching it, or it was tried recently; `timeout` a hosted asset read timed out; `error` the NET
 * image could not be read or decoded, or a hosted asset could not be read.
 */
export type NetAssetOutcome =
  | 'cached'
  | 'matched'
  | 'no-candidate'
  | 'no-match'
  | 'claimed-elsewhere'
  | 'timeout'
  | 'error'

export interface NetAssetResolution {
  /** The CDN URL, when the name resolves */
  readonly url?: string
  readonly outcome: NetAssetOutcome
}

type DatabaseService = typeof Database.Service

const resolution = (outcome: NetAssetOutcome, cdnPath?: string | null): NetAssetResolution =>
  cdnPath ? { url: netAssetCdnUrl(cdnPath), outcome } : { outcome }

export interface NetAssetResolver<R> {
  readonly index: NetAssetIndex
  /** The NET image's bytes (the NET client's session, a public URL) */
  readonly loadNetImage: (asset: NetAssetReference) => Effect.Effect<Uint8Array, NetRequestError, R>
  /** A hosted asset at full size, or why it cannot be read (undefined: unreadable) */
  readonly loadHostedAsset: (path: string) => Effect.Effect<Uint8Array | HostedAssetMiss | undefined, never, R>
}

/**
 * Records a sighting of a NET file name and answers the CDN URL it resolves to, or undefined while unknown. See
 * {@link resolveNetAssetOutcome}.
 */
export const resolveNetAsset = <R>(asset: NetAssetReference, resolver: NetAssetResolver<R>) =>
  resolveNetAssetOutcome(asset, resolver).pipe(Effect.map((resolution) => resolution.url))

/**
 * Records a sighting of a NET file name and answers the CDN URL it resolves to (undefined while unknown) with what
 * happened. A name seen for the first time is matched against the index once, by whichever import claims the attempt
 * first. A finished match that found nothing (`no-candidate`, `no-match`) keeps the claim for 6 hours; one that could
 * not finish (the NET image or a hosted asset could not be read) is tried again after 2 minutes, and one interrupted
 * (the import ran out of time) at once. Fails on a database error only.
 */
export const resolveNetAssetOutcome = Effect.fn('NetAssets.resolve')(function* <R>(
  asset: NetAssetReference,
  resolver: NetAssetResolver<R>,
) {
  const database = yield* Database
  const [row] = yield* database.query('NetAssets.recordSighting', (db) =>
    db
      .insert(netAssetVocabulary)
      .values({ id: newNetAssetId(), kind: asset.kind, source_key: asset.sourceKey, source_url: asset.sourceUrl })
      .onConflictDoUpdate({
        target: [netAssetVocabulary.kind, netAssetVocabulary.source_key],
        set: { last_seen_at: sql`now()`, seen_count: sql`${netAssetVocabulary.seen_count} + 1` },
      })
      .returning({ id: netAssetVocabulary.id, cdn_path: netAssetVocabulary.cdn_path }),
  )
  if (!row) return resolution('error')
  if (row.cdn_path) return resolution('cached', row.cdn_path)

  // The claim and its release are one step: whatever ends the match (an answer, a failure, an interruption when the
  // import runs out of time) settles the claim, with nothing in between where an interruption could keep it
  const settled = yield* Effect.acquireUseRelease(
    claimMatch(database, row.id),
    (claimed) =>
      claimed
        ? matchClaimed(database, row.id, asset, resolver)
        : Effect.succeed<ClaimedMatch>({ resolution: resolution('claimed-elsewhere'), finished: true }),
    (claimed, exit) => (claimed ? settleClaim(database, row.id, exit) : Effect.void),
  )
  return settled.resolution
})

/**
 * Looks up a NET asset in `net_asset_vocabulary` without inserting an unverified sighting row. When no resolved CDN
 * path exists yet, fetches and matches the image against `resolver.index`; only a verified `'matched'` result writes a
 * resolved row to `net_asset_vocabulary`, so public/unauthenticated misses cannot pollute the table.
 */
export const resolveVerifiedNetAssetOutcome = Effect.fn('NetAssets.resolveVerified')(function* <R>(
  asset: NetAssetReference,
  resolver: NetAssetResolver<R>,
) {
  const database = yield* Database
  const [existing] = yield* database.query('NetAssets.lookup', (db) =>
    db
      .select({ cdn_path: netAssetVocabulary.cdn_path })
      .from(netAssetVocabulary)
      .where(and(eq(netAssetVocabulary.kind, asset.kind), eq(netAssetVocabulary.source_key, asset.sourceKey)))
      .limit(1),
  )
  if (existing?.cdn_path) return resolution('cached', existing.cdn_path)

  const result = yield* resolver.loadNetImage(asset).pipe(
    Effect.flatMap((image) => compareNetImage(resolver.index, asset.kind, image, resolver.loadHostedAsset)),
    Effect.catch(() => Effect.succeed({ kind: 'failed' } as const)),
  )
  if (result.kind === 'failed' || result.kind === 'incomplete') {
    const outcome = result.kind === 'incomplete' && result.reason === 'timeout' ? 'timeout' : 'error'
    return resolution(outcome)
  }
  if (result.kind !== 'matched') return resolution(result.kind)

  const { match } = result
  const [resolved] = yield* database.query('NetAssets.recordVerifiedMatch', (db) =>
    db
      .insert(netAssetVocabulary)
      .values({
        id: newNetAssetId(),
        kind: asset.kind,
        source_key: asset.sourceKey,
        source_url: asset.sourceUrl,
        cdn_path: match.path,
        resolved_by: 'index',
        resolved_at: sql`now()`,
      })
      .onConflictDoUpdate({
        target: [netAssetVocabulary.kind, netAssetVocabulary.source_key],
        set: {
          cdn_path: sql`COALESCE(${netAssetVocabulary.cdn_path}, EXCLUDED.cdn_path)`,
          resolved_by: sql`COALESCE(${netAssetVocabulary.resolved_by}, EXCLUDED.resolved_by)`,
          resolved_at: sql`COALESCE(${netAssetVocabulary.resolved_at}, EXCLUDED.resolved_at)`,
        },
      })
      .returning({ cdn_path: netAssetVocabulary.cdn_path }),
  )
  return resolved?.cdn_path ? resolution('matched', resolved.cdn_path) : resolution('error')
})

/**
 * Claims the attempt to match a row that is not resolved yet: answers false when another import holds it or it was
 * tried recently. Only {@link resolveNetAssetOutcome} takes a claim, together with the release in {@link settleClaim}.
 */
const claimMatch = (database: DatabaseService, id: string) =>
  database
    .query('NetAssets.claimMatch', (db) =>
      db
        .update(netAssetVocabulary)
        .set({ match_attempted_at: sql`now()` })
        .where(
          and(
            eq(netAssetVocabulary.id, id),
            isNull(netAssetVocabulary.cdn_path),
            or(
              isNull(netAssetVocabulary.match_attempted_at),
              lt(netAssetVocabulary.match_attempted_at, sql`now() - ${MATCH_RETRY_INTERVAL}`),
            ),
          ),
        )
        .returning({ id: netAssetVocabulary.id }),
    )
    .pipe(Effect.map((claimed) => claimed.length > 0))

/** What a claimed match answers, and whether it could finish (a match that could not is tried again soon) */
interface ClaimedMatch {
  readonly resolution: NetAssetResolution
  readonly finished: boolean
}

/**
 * Settles a claim when the match ends. A finished match keeps it: a no-candidate or no-match waits 6 hours, and a
 * matched row is resolved. One that could not finish (an unreadable picture, a database error) keeps it for 2 minutes
 * only: the claim then looks 6 hours old. An interrupted one (the import ran out of time, a shutdown) hands the attempt
 * back, so the next import tries again at once.
 */
const settleClaim = (database: DatabaseService, id: string, exit: Exit.Exit<ClaimedMatch, unknown>) => {
  if (Exit.isSuccess(exit) && exit.value.finished) return Effect.void
  const interrupted = Exit.hasInterrupts(exit)
  return database
    .query(interrupted ? 'NetAssets.releaseClaim' : 'NetAssets.retryMatchSoon', (db) =>
      db
        .update(netAssetVocabulary)
        .set({
          match_attempted_at: interrupted ? null : sql`now() - ${MATCH_RETRY_INTERVAL} + ${MATCH_FAILURE_RETRY_DELAY}`,
        })
        .where(and(eq(netAssetVocabulary.id, id), isNull(netAssetVocabulary.cdn_path))),
    )
    .pipe(Effect.ignore)
}

const matchClaimed = Effect.fnUntraced(function* <R>(
  database: DatabaseService,
  id: string,
  asset: NetAssetReference,
  resolver: NetAssetResolver<R>,
) {
  const result = yield* resolver.loadNetImage(asset).pipe(
    Effect.flatMap((image) => compareNetImage(resolver.index, asset.kind, image, resolver.loadHostedAsset)),
    Effect.catch(() => Effect.succeed({ kind: 'failed' } as const)),
  )
  if (result.kind === 'failed' || result.kind === 'incomplete') {
    const outcome = result.kind === 'incomplete' && result.reason === 'timeout' ? 'timeout' : 'error'
    return { resolution: resolution(outcome), finished: false } satisfies ClaimedMatch
  }
  if (result.kind !== 'matched') return { resolution: resolution(result.kind), finished: true } satisfies ClaimedMatch
  const { match } = result

  const [resolved] = yield* database.query('NetAssets.recordMatch', (db) =>
    db
      .update(netAssetVocabulary)
      .set({ cdn_path: match.path, resolved_by: 'index', resolved_at: sql`now()` })
      .where(and(eq(netAssetVocabulary.id, id), isNull(netAssetVocabulary.cdn_path)))
      .returning({ cdn_path: netAssetVocabulary.cdn_path }),
  )
  // Someone resolved it meanwhile (the operator script): theirs stands
  const cdnPath =
    resolved?.cdn_path ??
    (yield* database.query('NetAssets.readResolution', (db) =>
      db
        .select({ cdn_path: netAssetVocabulary.cdn_path })
        .from(netAssetVocabulary)
        .where(eq(netAssetVocabulary.id, id)),
    ))[0]?.cdn_path
  return {
    resolution: cdnPath ? resolution('matched', cdnPath) : resolution('error'),
    finished: true,
  } satisfies ClaimedMatch
})