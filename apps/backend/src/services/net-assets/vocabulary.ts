/**
 * The NET asset vocabulary (`net_asset_vocabulary`, meta#88): what a maimai NET icon or nameplate file name resolves
 * to on our CDN. Only the CDN URL ever leaves this module. An import's own match points at the hosted game asset
 * (`assetbundle/icon/ui_icon_NNNNNN.png`), since the backend cannot write to the bucket; the operator script then
 * publishes it under our id (`assetbundle/net-<kind>/<id>.png`) and moves the row there. Clients treat the URL as
 * opaque, so the move needs nothing from them.
 */
import { randomBytes } from 'node:crypto'
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/index'
import { netAssetVocabulary } from '../../db/schema'
import type { NetRequestError } from '../../lib/functions/client'
import type { NetAssetReference } from '../../lib/functions/parsePlayerProfile'
import type { NetAssetIndex } from './asset-index'
import { matchNetImage } from './match'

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

export interface NetAssetResolver<R> {
  readonly index: NetAssetIndex
  /** The NET image's bytes (the NET client's session, a public URL) */
  readonly loadNetImage: (asset: NetAssetReference) => Effect.Effect<Uint8Array, NetRequestError, R>
  /** A hosted asset at full size, or undefined when it cannot be read */
  readonly loadHostedAsset: (path: string) => Effect.Effect<Uint8Array | undefined, never, R>
}

/**
 * Records a sighting of a NET file name and answers the CDN URL it resolves to, or undefined while unknown. A name
 * seen for the first time (or not matched for 6 hours) is matched against the index once, by whichever import claims
 * the attempt first. Fails on a database error only; a NET image that cannot be read or matched leaves the row
 * unresolved for the operator script.
 */
export const resolveNetAsset = Effect.fn('NetAssets.resolve')(function* <R>(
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
  if (!row) return undefined
  if (row.cdn_path) return netAssetCdnUrl(row.cdn_path)

  const claimed = yield* database.query('NetAssets.claimMatch', (db) =>
    db
      .update(netAssetVocabulary)
      .set({ match_attempted_at: sql`now()` })
      .where(
        and(
          eq(netAssetVocabulary.id, row.id),
          isNull(netAssetVocabulary.cdn_path),
          or(
            isNull(netAssetVocabulary.match_attempted_at),
            lt(netAssetVocabulary.match_attempted_at, sql`now() - ${MATCH_RETRY_INTERVAL}`),
          ),
        ),
      )
      .returning({ id: netAssetVocabulary.id }),
  )
  if (claimed.length === 0) return undefined

  // An import that gives up mid-match (its time budget ran out) hands the attempt back, so the next import tries again
  // at once rather than in 6 hours
  const releaseClaim = database
    .query('NetAssets.releaseClaim', (db) =>
      db
        .update(netAssetVocabulary)
        .set({ match_attempted_at: null })
        .where(and(eq(netAssetVocabulary.id, row.id), isNull(netAssetVocabulary.cdn_path))),
    )
    .pipe(Effect.ignore)
  const match = yield* resolver.loadNetImage(asset).pipe(
    Effect.flatMap((image) => matchNetImage(resolver.index, asset.kind, image, resolver.loadHostedAsset)),
    Effect.orElseSucceed(() => undefined),
    Effect.onInterrupt(() => releaseClaim),
  )
  if (!match) return undefined

  const [resolved] = yield* database.query('NetAssets.recordMatch', (db) =>
    db
      .update(netAssetVocabulary)
      .set({ cdn_path: match.path, resolved_by: 'index', resolved_at: sql`now()` })
      .where(and(eq(netAssetVocabulary.id, row.id), isNull(netAssetVocabulary.cdn_path)))
      .returning({ cdn_path: netAssetVocabulary.cdn_path }),
  )
  // Someone resolved it meanwhile (the operator script): theirs stands
  const cdnPath =
    resolved?.cdn_path ??
    (yield* database.query('NetAssets.readResolution', (db) =>
      db
        .select({ cdn_path: netAssetVocabulary.cdn_path })
        .from(netAssetVocabulary)
        .where(eq(netAssetVocabulary.id, row.id)),
    ))[0]?.cdn_path
  return cdnPath ? netAssetCdnUrl(cdnPath) : undefined
})