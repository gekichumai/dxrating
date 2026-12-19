import { createHash } from 'node:crypto'
import { DifficultyEnum, TypeEnum } from '@gekichumai/dxdata'
import {
  extractNetCombo,
  extractNetSync,
  normalizeDivingFishRows,
  normalizeKamaitachiPbs,
  normalizeLxnsScores,
  normalizeMaimaiNetRecords,
  normalizeMaishiftRecords,
  toAchievementInt,
  type DivingFishB50ChartHint,
  type DivingFishB50Charts,
  type DivingFishRow,
  type SongCatalog,
} from '@gekichumai/maimai-domain'
import { Cause, Effect } from 'effect'
import { HttpBody } from 'effect/http'
import { z } from 'zod'
import type { AuthParams, StateUpdateCallback } from '../../lib/functions/client'
import type { RecentRecord } from '../../lib/functions/record'
import { HttpClient } from '../http-client'
import type { Named } from '@gdp-ts/core'
import type { ViewerIs } from '../../proofs/viewer-is'
import { NetImportFailure } from '../functions/fetch-net-records/answer'
import { runNetImport } from '../functions/fetch-net-records/run'
import { fetchPlayerWithScores, LxnsError } from '../lxns/viewer'
import { DivingFishError, fetchMyRecords as fetchDivingFishMyRecords } from '../diving-fish/viewer'
import {
  fetchMyRecords as fetchKamaitachiMyRecords,
  fetchPublicRecords as fetchKamaitachiPublicRecords,
  KamaitachiError,
  type KamaitachiRecordsPayload,
} from '../kamaitachi/viewer'
import type { ServerPlaylogRecord } from './playlogs'
import {
  fetchMyRecords as fetchMaishiftMyRecords,
  fetchPublicRecords as fetchMaishiftPublicRecords,
  MaishiftError,
  normalizeMaishiftHandle,
  type MaishiftRecordsPayload,
  type MaishiftRegion,
} from '../maishift/viewer'
import { ServerImportFailure, type UpstreamFetch } from './server-imports'

// --- maimai NET ---

/**
 * The source account of a NET import when the friend code page cannot be read: `sha256('<region>:<SEGA ID>')`
 * (kind `segaid_hash`). The SEGA ID itself is never stored (design §6.2, §7.2).
 */
export const segaIdHash = (region: 'jp' | 'intl', segaId: string) =>
  createHash('sha256').update(`${region}:${segaId}`).digest('hex')

export function normalizeMaimaiNetPlaylogs(
  catalog: SongCatalog,
  region: 'jp' | 'intl',
  rows: readonly RecentRecord[],
): ServerPlaylogRecord[] {
  const normalized: ServerPlaylogRecord[] = []
  for (const row of rows) {
    const type = row.sheet.type === 'standard' ? TypeEnum.STD : row.sheet.type === 'dx' ? TypeEnum.DX : null
    const difficulty = Object.values(DifficultyEnum).includes(row.sheet.difficulty as DifficultyEnum)
      ? (row.sheet.difficulty as DifficultyEnum)
      : null
    if (!type || !difficulty) continue
    const sheet = catalog.resolveReference({ kind: 'title', title: row.sheet.songId, type, difficulty })
    if (!sheet) continue
    if (!row.play.timestamp) continue
    const playedAt = new Date(row.play.timestamp)
    if (Number.isNaN(playedAt.getTime())) continue
    const achievement = toAchievementInt(row.achievement.rate / 10000)
    if (achievement === null) continue
    const track =
      Number.isInteger(row.play.track) && row.play.track >= 1 && row.play.track <= 10 ? row.play.track : null
    const dxScore =
      Number.isSafeInteger(row.achievement.dxScore?.achieved) && row.achievement.dxScore.achieved >= 0
        ? row.achievement.dxScore.achieved
        : null
    const sourceMaxDxScore =
      Number.isSafeInteger(row.achievement.dxScore?.total) && row.achievement.dxScore.total > 0
        ? row.achievement.dxScore.total
        : null
    const playlogDetail = row.playlogDetail ?? null
    normalized.push({
      sheetId: sheet.id,
      playedAt,
      track,
      placeName: null,
      region,
      achievement,
      dxScore,
      comboFlag: extractNetCombo(row.achievement.flags),
      syncFlag: extractNetSync(row.achievement.flags),
      fastCount: playlogDetail?.fast ?? null,
      lateCount: playlogDetail?.late ?? null,
      providerRecordId: null,
      playlogDetail,
      sourceMaxDxScore,
    })
  }
  return normalized
}

/**
 * Fetches a maimai NET import (design §6.2, §7.1) with `runNetImport`'s server plan: logs in, reads the friend code
 * page, then every difficulty page of the music records (strict, retried by #368: any failure fails the job and
 * writes nothing), followed by recent plays + playlog details (best effort, bounded: failures never fail the import).
 * The SEGA ID and password are used for the login of this fetch only.
 *
 * Like every NET import, it reads the player profile after the records (meta#88), so a device that imports through
 * the server can show the player's maimai NET icon too (gekichumai/dxrating-ios#245). It is answered with the job,
 * never stored, and never part of the payload hash. A failure of maimai NET fails the job with the code of its answer
 * (answer.ts).
 */
export const fetchNetImport = (
  region: 'jp' | 'intl',
  auth: AuthParams,
  onProgress?: StateUpdateCallback,
  options?: { recentPlaylogsAfter?: Date | null },
) =>
  runNetImport(
    region,
    auth,
    { kind: 'server', recentPlaylogs: { after: options?.recentPlaylogsAfter ?? null } },
    { onProgress },
  ).pipe(
    Effect.mapError(
      (error) =>
        new ServerImportFailure({
          code: error instanceof NetImportFailure ? error.answer.serverImportCode : 'internal_error',
        }),
    ),
    Effect.map(
      ({ musicRecords, recentRecords, friendCode, playerProfile }): UpstreamFetch => ({
        payload: recentRecords?.length ? { musicRecords, recentRecords } : musicRecords,
        normalize: (catalog) => normalizeMaimaiNetRecords(catalog, musicRecords),
        ...(recentRecords?.length
          ? { normalizePlaylogs: (catalog: SongCatalog) => normalizeMaimaiNetPlaylogs(catalog, region, recentRecords) }
          : {}),
        sourceAccountId: friendCode ?? segaIdHash(region, auth.id),
        sourceAccountKind: friendCode ? 'friend_code' : 'segaid_hash',
        ...(playerProfile ? { playerProfile } : {}),
      }),
    ),
  )

// --- LXNS ---

const lxnsFailure = (error: unknown) => {
  if (error instanceof LxnsError) {
    return new ServerImportFailure({ code: error.reason ?? 'upstream_error' })
  }
  if (Cause.isTimeoutError(error)) return new ServerImportFailure({ code: 'timeout' })
  return new ServerImportFailure({ code: 'upstream_error' })
}

/**
 * Fetches an LXNS import with the user's stored OAuth connection (refreshed as the LXNS service does): the player,
 * whose friend code is the source account, then every score, both with one access token.
 */
export const fetchLxnsImport = <U>(viewer: Named<U, string>, proof: ViewerIs<U>) =>
  Effect.gen(function* () {
    const { player, scores } = yield* fetchPlayerWithScores(viewer, proof)
    return {
      payload: scores,
      normalize: (catalog) =>
        normalizeLxnsScores(
          catalog,
          scores.map((score) => ({
            id: score.id,
            songName: score.song_name,
            level: score.level,
            levelIndex: score.level_index,
            achievements: score.achievements,
            fc: score.fc,
            fs: score.fs,
            type: score.type,
            dxScore: score.dx_score,
          })),
        ),
      sourceAccountId: player.friend_code,
      sourceAccountKind: 'lxns_friend_code',
    } satisfies UpstreamFetch
  }).pipe(Effect.mapError(lxnsFailure))

// --- Diving-Fish ---

/** The public B50 query the Web and iOS clients use */
export const DIVING_FISH_B50_URL = 'https://www.diving-fish.com/api/maimaidxprober/query/player'

const DivingFishChartSchema = z.object({
  achievements: z.number(),
  fc: z.string().nullish(),
  fs: z.string().nullish(),
  level_index: z.number().int(),
  title: z.string(),
  type: z.string(),
  song_id: z.number().int(),
  dxScore: z.number().optional(),
})

const DivingFishB50HintSchema = z.object({
  song_id: z.number().int().optional(),
  title: z.string().optional(),
  type: z.string(),
  level_index: z.number().int(),
})

const DivingFishB50Schema = z.object({
  charts: z.object({ dx: z.array(z.unknown()), sd: z.array(z.unknown()) }),
})

export type DivingFishQuery = { username: string } | { qq: string }

function filterDivingFishRows(
  groups: ReadonlyArray<readonly [bucket: 'b15' | 'b35' | undefined, raw: ReadonlyArray<unknown>]>,
) {
  const rows: DivingFishRow[] = []
  let invalid = 0
  let masked = 0
  for (const [bucket, charts] of groups) {
    for (const chart of charts) {
      const row = DivingFishChartSchema.safeParse(chart)
      if (!row.success) {
        invalid += 1
        continue
      }
      // A masked row has no DX score (or 0): leave it out (`skippedMasked`) rather than storing a rounded value as verified.
      if (!row.data.dxScore) {
        masked += 1
        continue
      }
      rows.push({
        ...row.data,
        fc: row.data.fc || null,
        fs: row.data.fs || null,
        ...(bucket ? { bucket } : {}),
      })
    }
  }
  return { rows, invalid, masked }
}

function buildDivingFishNormalize(
  rows: DivingFishRow[],
  invalid: number,
  masked: number,
  b50?: DivingFishB50Charts | null,
) {
  return (catalog: SongCatalog) => {
    const result = normalizeDivingFishRows(catalog, rows, { b50 })
    const malformed = Array.from({ length: invalid }, () => ({
      provider: 'diving-fish' as const,
      code: 'invalid-achievement' as const,
      message: 'Malformed Diving-Fish row',
      row: null,
    }))
    const hidden = Array.from({ length: masked }, () => ({
      provider: 'diving-fish' as const,
      code: 'masked-score' as const,
      message: 'Diving-Fish row without a DX score (score mask): the achievement may be rounded',
      row: null,
    }))
    return { entries: result.entries, warnings: [...result.warnings, ...malformed, ...hidden] }
  }
}

function parseDivingFishB50Hints(
  charts: { readonly dx: ReadonlyArray<unknown>; readonly sd: ReadonlyArray<unknown> } | null,
): DivingFishB50Charts | null {
  if (!charts) return null
  const parseList = (items: ReadonlyArray<unknown>): DivingFishB50ChartHint[] =>
    items.flatMap((item) => {
      const parsed = DivingFishB50HintSchema.safeParse(item)
      return parsed.success ? [parsed.data] : []
    })
  return { dx: parseList(charts.dx), sd: parseList(charts.sd) }
}

/**
 * Fetches the public Diving-Fish B50 of a username or QQ number (design §6.2): `charts.dx` is the B15, `charts.sd`
 * the B35, and each record keeps its bucket. 400 is an unknown player, 403 one who does not share their data.
 */
export const fetchDivingFishImport = (query: DivingFishQuery) =>
  Effect.gen(function* () {
    const http = yield* HttpClient
    const json = yield* Effect.gen(function* () {
      const response = yield* http.post(DIVING_FISH_B50_URL, {
        headers: { 'Content-Type': 'application/json' },
        body: HttpBody.jsonUnsafe({ b50: 1, ...query }),
      })
      if (response.status === 400) return yield* new ServerImportFailure({ code: 'not_found' })
      if (response.status === 403) return yield* new ServerImportFailure({ code: 'forbidden' })
      if (response.status < 200 || response.status >= 300) {
        return yield* new ServerImportFailure({ code: 'upstream_error' })
      }
      return yield* response.json
    }).pipe(Effect.scoped, Effect.timeout('30 seconds'))
    const parsed = DivingFishB50Schema.safeParse(json)
    if (!parsed.success) return yield* new ServerImportFailure({ code: 'invalid_response' })
    const { rows, invalid, masked } = filterDivingFishRows([
      ['b15', parsed.data.charts.dx],
      ['b35', parsed.data.charts.sd],
    ])
    if (invalid > 0 && rows.length === 0 && masked === 0) {
      return yield* new ServerImportFailure({ code: 'invalid_response' })
    }
    return {
      payload: parsed.data.charts,
      normalize: buildDivingFishNormalize(rows, invalid, masked),
      sourceAccountId: 'username' in query ? query.username : query.qq,
      sourceAccountKind: 'username' in query ? 'df_username' : 'df_qq',
    } satisfies UpstreamFetch
  }).pipe(Effect.mapError((error) => (error instanceof ServerImportFailure ? error : lxnsFailure(error))))

const divingFishOauthFailure = (error: unknown) => {
  if (error instanceof DivingFishError) {
    return new ServerImportFailure({ code: error.reason ?? 'upstream_error' })
  }
  if (Cause.isTimeoutError(error)) return new ServerImportFailure({ code: 'timeout' })
  return new ServerImportFailure({ code: 'upstream_error' })
}

/** Fetches the full Diving-Fish records + best-effort B50 hints using the viewer's stored OAuth connection. */
export const fetchDivingFishOauthImport = <U>(viewer: Named<U, string>, proof: ViewerIs<U>) =>
  fetchDivingFishMyRecords(viewer, proof).pipe(
    Effect.flatMap((result) => {
      const { rows, invalid, masked } = filterDivingFishRows([[undefined, result.records]])
      if (invalid > 0 && rows.length === 0 && masked === 0) {
        return Effect.fail(new ServerImportFailure({ code: 'invalid_response' }))
      }
      const b50 = parseDivingFishB50Hints(result.charts)
      return Effect.succeed({
        payload: { records: result.records, charts: result.charts },
        normalize: buildDivingFishNormalize(rows, invalid, masked, b50),
        sourceAccountId: result.username || null,
        sourceAccountKind: 'df_oauth',
      } satisfies UpstreamFetch)
    }),
    Effect.mapError((error) => (error instanceof ServerImportFailure ? error : divingFishOauthFailure(error))),
  )

// --- maishift ---

const maishiftFailure = (error: unknown) => {
  if (error instanceof MaishiftError) {
    return new ServerImportFailure({ code: error.reason ?? 'upstream_error' })
  }
  if (Cause.isTimeoutError(error)) return new ServerImportFailure({ code: 'timeout' })
  return new ServerImportFailure({ code: 'upstream_error' })
}

const toMaishiftUpstreamFetch = (result: MaishiftRecordsPayload, fallbackHandle: string | null): UpstreamFetch => {
  const sourceAccountId = result.handle ?? fallbackHandle
  return {
    payload: { records: result.records, best: result.best },
    normalize: (catalog) => normalizeMaishiftRecords(catalog, result.records, result.best, result.songs),
    sourceAccountId,
    sourceAccountKind: sourceAccountId ? 'maishift_handle' : null,
  }
}

/** Fetches a maishift import using the signed-in viewer's stored OAuth connection. */
export const fetchMaishiftOauthImport = <U>(viewer: Named<U, string>, proof: ViewerIs<U>, region: MaishiftRegion) =>
  fetchMaishiftMyRecords(viewer, proof, region).pipe(
    Effect.map((result) => toMaishiftUpstreamFetch(result, null)),
    Effect.mapError(maishiftFailure),
  )

/** Fetches a maishift import from a public `@handle` profile without requiring user OAuth tokens. */
export const fetchMaishiftHandleImport = (rawHandle: string, region: MaishiftRegion) =>
  fetchMaishiftPublicRecords(rawHandle, region).pipe(
    Effect.map((result) => toMaishiftUpstreamFetch(result, normalizeMaishiftHandle(rawHandle) ?? rawHandle)),
    Effect.mapError(maishiftFailure),
  )

// --- Kamaitachi ---

const kamaitachiFailure = (error: unknown) => {
  if (error instanceof KamaitachiError) {
    return new ServerImportFailure({ code: error.reason ?? 'upstream_error' })
  }
  if (Cause.isTimeoutError(error)) return new ServerImportFailure({ code: 'timeout' })
  return new ServerImportFailure({ code: 'upstream_error' })
}

const toKamaitachiUpstreamFetch = (result: KamaitachiRecordsPayload): UpstreamFetch => ({
  payload: { pbs: result.pbs, charts: result.charts, songs: result.songs },
  normalize: (catalog) =>
    normalizeKamaitachiPbs(catalog, { pbs: result.pbs, charts: result.charts, songs: result.songs }),
  sourceAccountId: result.userId,
  sourceAccountKind: 'kamaitachi_user_id',
})

/** Fetches a Kamaitachi import using the signed-in viewer's stored OAuth token. */
export const fetchKamaitachiOauthImport = <U>(viewer: Named<U, string>, proof: ViewerIs<U>) =>
  fetchKamaitachiMyRecords(viewer, proof).pipe(
    Effect.map(toKamaitachiUpstreamFetch),
    Effect.mapError(kamaitachiFailure),
  )

/** Fetches a Kamaitachi import from a public username or user ID without requiring OAuth tokens. */
export const fetchKamaitachiPublicImport = (user: string) =>
  fetchKamaitachiPublicRecords(user).pipe(Effect.map(toKamaitachiUpstreamFetch), Effect.mapError(kamaitachiFailure))