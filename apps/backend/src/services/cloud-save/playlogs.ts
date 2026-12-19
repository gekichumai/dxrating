import type {
  PlaylogChangesDTO,
  PlaylogDTO,
  PlaylogDetailDTO,
  PlaylogUploadItem,
  PlaylogsUploadResultDTO,
} from '@gekichumai/api-contract'
import {
  isClientImportSource,
  isPublicSheetId,
  sanitizePlaylogDetailForSheet,
  scoreValidationChartOf,
  UNKNOWN_SCORE_VALIDATION_CHART,
  validateScore,
  type ComboFlag,
  type EntryMethod,
  type FetchedBy,
  type Region,
  type ScoreSource,
  type SongCatalog,
  type SyncFlag,
  type Verification,
} from '@gekichumai/maimai-domain'
import { Effect } from 'effect'
import type { Database } from '../../db/index'
import { WRITE_BATCH_SIZE, type LockedSave } from './records'
import { findSave, lockSave, saveTransaction } from './saves'

type DatabaseService = typeof Database.Service

export interface PlaylogRow {
  id: bigint | number | string
  sheet_id: string
  played_at: Date
  track: number | null
  place_name: string | null
  region: string | null
  achievement: number
  dx_score: number | null
  combo_flag: string | null
  sync_flag: string | null
  fast_count: number | null
  late_count: number | null
  provider_record_id: string | null
  playlog_detail: PlaylogDetailDTO | null
  source: string
  claimed_source: string | null
  fetched_by: string
  verification: string
  entry_method: string
  source_account_id: string | null
  import_job_id: string | null
  raw_payload_sha256: string | null
  fetched_at: Date | null
  revision: bigint | number | string
  created_at: Date
}

export const PLAYLOG_COLUMNS = `
  id, sheet_id, played_at, track, place_name, region, achievement, dx_score, combo_flag, sync_flag,
  fast_count, late_count, provider_record_id, playlog_detail, source, claimed_source, fetched_by,
  verification, entry_method, source_account_id, import_job_id, raw_payload_sha256, fetched_at,
  revision, created_at`

export function toPlaylogDTO(row: PlaylogRow): PlaylogDTO {
  return {
    id: Number(row.id),
    sheetId: row.sheet_id,
    playedAt: row.played_at.toISOString(),
    track: row.track,
    placeName: row.place_name,
    region: row.region as PlaylogDTO['region'],
    achievement: row.achievement,
    dxScore: row.dx_score,
    comboFlag: row.combo_flag as ComboFlag,
    syncFlag: row.sync_flag as SyncFlag,
    fastCount: row.fast_count,
    lateCount: row.late_count,
    providerRecordId: row.provider_record_id,
    playlogDetail: row.playlog_detail,
    provenance: {
      source: row.source as ScoreSource,
      claimedSource: row.claimed_source,
      fetchedBy: row.fetched_by as FetchedBy,
      verification: row.verification as Verification,
      entryMethod: row.entry_method as EntryMethod,
      sourceAccountId: row.source_account_id,
      importJobId: row.import_job_id,
      rawPayloadSha256: row.raw_payload_sha256,
      fetchedAt: row.fetched_at ? row.fetched_at.toISOString() : null,
    },
    revision: Number(row.revision),
    createdAt: row.created_at.toISOString(),
  }
}

export interface PlaylogCandidate {
  sheetId: string
  playedAt: Date
  track: number | null
  placeName: string | null
  region: Region | null
  achievement: number
  dxScore: number | null
  comboFlag: ComboFlag
  syncFlag: SyncFlag
  fastCount: number | null
  lateCount: number | null
  providerRecordId: string | null
  playlogDetail: unknown
  sourceMaxDxScore?: number | null
  source: ScoreSource
  claimedSource: string | null
  fetchedBy: FetchedBy
  verification: Verification
  entryMethod: EntryMethod
  sourceAccountId: string | null
  importJobId: string | null
  rawPayloadSha256: string | null
  fetchedAt: Date | null
}

/** A normalized playlog produced by a server import before job provenance is attached. */
export type ServerPlaylogRecord = Omit<
  PlaylogCandidate,
  | 'source'
  | 'claimedSource'
  | 'fetchedBy'
  | 'verification'
  | 'entryMethod'
  | 'sourceAccountId'
  | 'importJobId'
  | 'rawPayloadSha256'
  | 'fetchedAt'
>

interface ValidatedPlaylog {
  sheetId: string
  playedAt: Date
  track: number | null
  placeName: string | null
  region: Region | null
  achievement: number
  dxScore: number | null
  comboFlag: ComboFlag
  syncFlag: SyncFlag
  fastCount: number | null
  lateCount: number | null
  providerRecordId: string | null
  playlogDetail: PlaylogDetailDTO | null
  source: ScoreSource
  claimedSource: string | null
  fetchedBy: FetchedBy
  verification: Verification
  entryMethod: EntryMethod
  sourceAccountId: string | null
  importJobId: string | null
  rawPayloadSha256: string | null
  fetchedAt: Date | null
}

type StoredPlaylogState = ValidatedPlaylog & {
  id: number | null
  revision: number
}

const dedupKey = (sheetId: string, playedAt: Date, track: number | null, achievement: number) =>
  `${sheetId}\0${playedAt.getTime()}\0${track ?? ''}\0${achievement}`

const isStorableDate = (date: Date) => {
  const time = date.getTime()
  if (Number.isNaN(time)) return false
  const year = date.getUTCFullYear()
  return year >= 1 && year <= 9999
}

function validateCandidate(candidate: PlaylogCandidate, catalog: SongCatalog | null): ValidatedPlaylog | null {
  if (!isPublicSheetId(candidate.sheetId) || !isStorableDate(candidate.playedAt)) return null
  if (candidate.fetchedAt !== null && !isStorableDate(candidate.fetchedAt)) return null
  if (candidate.track !== null && (!Number.isInteger(candidate.track) || candidate.track < 1 || candidate.track > 10)) {
    return null
  }
  const sheet = catalog ? catalog.getById(candidate.sheetId) : null
  const provider = candidate.claimedSource ?? candidate.source
  const rules = validateScore(
    {
      achievement: candidate.achievement,
      comboFlag: candidate.comboFlag,
      syncFlag: candidate.syncFlag,
      dxScore: candidate.dxScore,
    },
    catalog && sheet
      ? scoreValidationChartOf(catalog, sheet, {
          provider,
          sourceMaxDxScore: candidate.sourceMaxDxScore,
        })
      : UNKNOWN_SCORE_VALIDATION_CHART,
  )
  if (rules.length > 0) return null

  const playlogDetail = sanitizePlaylogDetailForSheet(
    candidate.playlogDetail ?? null,
    sheet,
    candidate.dxScore,
  ) as PlaylogDetailDTO | null
  const fastCount = candidate.fastCount ?? playlogDetail?.fast ?? null
  const lateCount = candidate.lateCount ?? playlogDetail?.late ?? null

  return {
    sheetId: candidate.sheetId,
    playedAt: candidate.playedAt,
    track: candidate.track,
    placeName: candidate.placeName,
    region: candidate.region,
    achievement: candidate.achievement,
    dxScore: candidate.dxScore,
    comboFlag: candidate.comboFlag,
    syncFlag: candidate.syncFlag,
    fastCount,
    lateCount,
    providerRecordId: candidate.providerRecordId,
    playlogDetail,
    source: candidate.source,
    claimedSource: candidate.claimedSource,
    fetchedBy: candidate.fetchedBy,
    verification: candidate.verification,
    entryMethod: candidate.entryMethod,
    sourceAccountId: candidate.sourceAccountId,
    importJobId: candidate.importJobId,
    rawPayloadSha256: candidate.rawPayloadSha256,
    fetchedAt: candidate.fetchedAt,
  }
}

function rowToState(row: PlaylogRow): StoredPlaylogState {
  return {
    id: Number(row.id),
    sheetId: row.sheet_id,
    playedAt: row.played_at,
    track: row.track,
    placeName: row.place_name,
    region: row.region as Region | null,
    achievement: row.achievement,
    dxScore: row.dx_score,
    comboFlag: row.combo_flag as ComboFlag,
    syncFlag: row.sync_flag as SyncFlag,
    fastCount: row.fast_count,
    lateCount: row.late_count,
    providerRecordId: row.provider_record_id,
    playlogDetail: row.playlog_detail,
    source: row.source as ScoreSource,
    claimedSource: row.claimed_source,
    fetchedBy: row.fetched_by as FetchedBy,
    verification: row.verification as Verification,
    entryMethod: row.entry_method as EntryMethod,
    sourceAccountId: row.source_account_id,
    importJobId: row.import_job_id,
    rawPayloadSha256: row.raw_payload_sha256,
    fetchedAt: row.fetched_at,
    revision: Number(row.revision),
  }
}

/**
 * Validates, deduplicates, and writes playlogs for a save inside an existing transaction holding `save` `FOR UPDATE`.
 *
 * Dedup key: `(save_id, sheet_id, played_at, track, achievement)` (`NULLS NOT DISTINCT`).
 * - An identical duplicate that neither upgrades `verification` (`client_reported` -> `verified`) nor fills a missing
 *   `playlog_detail` leaves the row untouched with zero `playlog_revision` bump.
 * - An upgrade or detail-fill bumps `playlog_revision` (independent of `score_saves.revision`) and updates only the
 *   affected row; verified provenance is never downgraded when a client upload supplies a missing `playlog_detail`.
 */
export const applyPlaylogs = (
  database: DatabaseService,
  save: LockedSave,
  candidates: readonly PlaylogCandidate[],
  catalog: SongCatalog | null,
) =>
  Effect.gen(function* () {
    const validated: ValidatedPlaylog[] = []
    let rejected = 0
    for (const candidate of candidates) {
      const valid = validateCandidate(candidate, catalog)
      if (valid) validated.push(valid)
      else rejected += 1
    }

    if (validated.length === 0) {
      return {
        playlogRevision: save.playlogRevision,
        inserted: 0,
        upgraded: 0,
        unchanged: 0,
        rejected,
      } satisfies PlaylogsUploadResultDTO
    }

    const sheetIds = [...new Set(validated.map((item) => item.sheetId))]
    const playedAts = [...new Set(validated.map((item) => item.playedAt.toISOString()))]
    const { rows: existingRows } = yield* database.raw<PlaylogRow>(
      'CloudSave.loadPlaylogsForDedup',
      `SELECT ${PLAYLOG_COLUMNS} FROM score_playlogs
       WHERE save_id = $1 AND sheet_id = ANY($2::text[]) AND played_at = ANY($3::timestamptz[])`,
      [save.id, sheetIds, playedAts],
    )

    const byKey = new Map<string, StoredPlaylogState>()
    for (const row of existingRows) {
      const state = rowToState(row)
      byKey.set(dedupKey(state.sheetId, state.playedAt, state.track, state.achievement), state)
    }

    let playlogRevision = save.playlogRevision
    let inserted = 0
    let upgraded = 0
    let unchanged = 0
    const inserts = new Map<string, StoredPlaylogState>()
    const updates = new Map<number, StoredPlaylogState>()

    for (const item of validated) {
      const key = dedupKey(item.sheetId, item.playedAt, item.track, item.achievement)
      const existing = byKey.get(key)
      if (!existing) {
        const next: StoredPlaylogState = { ...item, id: null, revision: ++playlogRevision }
        byKey.set(key, next)
        inserts.set(key, next)
        inserted += 1
        continue
      }

      const isVerificationUpgrade = existing.verification !== 'verified' && item.verification === 'verified'
      const fillsDetail = existing.playlogDetail === null && item.playlogDetail !== null
      if (!isVerificationUpgrade && !fillsDetail) {
        unchanged += 1
        continue
      }

      const nextRevision = ++playlogRevision
      const updated: StoredPlaylogState = isVerificationUpgrade
        ? {
            ...existing,
            placeName: item.placeName ?? existing.placeName,
            region: item.region ?? existing.region,
            dxScore: item.dxScore ?? existing.dxScore,
            comboFlag: item.comboFlag ?? existing.comboFlag,
            syncFlag: item.syncFlag ?? existing.syncFlag,
            fastCount: item.fastCount ?? existing.fastCount,
            lateCount: item.lateCount ?? existing.lateCount,
            providerRecordId: item.providerRecordId ?? existing.providerRecordId,
            playlogDetail: item.playlogDetail ?? existing.playlogDetail,
            source: item.source,
            claimedSource: item.claimedSource,
            fetchedBy: item.fetchedBy,
            verification: item.verification,
            entryMethod: item.entryMethod,
            sourceAccountId: item.sourceAccountId,
            importJobId: item.importJobId,
            rawPayloadSha256: item.rawPayloadSha256,
            fetchedAt: item.fetchedAt,
            revision: nextRevision,
          }
        : {
            ...existing,
            fastCount: existing.fastCount ?? item.fastCount,
            lateCount: existing.lateCount ?? item.lateCount,
            playlogDetail: item.playlogDetail,
            revision: nextRevision,
          }

      byKey.set(key, updated)
      if (updated.id === null) {
        inserts.set(key, updated)
      } else {
        updates.set(updated.id, updated)
      }
      upgraded += 1
    }

    const insertList = [...inserts.values()]
    for (let offset = 0; offset < insertList.length; offset += WRITE_BATCH_SIZE) {
      yield* insertPlaylogBatch(database, save, insertList.slice(offset, offset + WRITE_BATCH_SIZE))
    }

    const updateList = [...updates.values()]
    for (let offset = 0; offset < updateList.length; offset += WRITE_BATCH_SIZE) {
      yield* updatePlaylogBatch(database, save, updateList.slice(offset, offset + WRITE_BATCH_SIZE))
    }

    if (playlogRevision !== save.playlogRevision) {
      yield* database.raw(
        'CloudSave.advancePlaylogRevision',
        `UPDATE score_saves SET playlog_revision = $2, updated_at = $3 WHERE id = $1`,
        [save.id, playlogRevision, save.now],
      )
      save.playlogRevision = playlogRevision
    }

    return {
      playlogRevision,
      inserted,
      upgraded,
      unchanged,
      rejected,
    } satisfies PlaylogsUploadResultDTO
  })

const insertPlaylogBatch = (database: DatabaseService, save: LockedSave, rows: StoredPlaylogState[]) =>
  database.raw(
    'CloudSave.insertPlaylogs',
    `INSERT INTO score_playlogs (
       save_id, user_id, sheet_id, played_at, track, place_name, region, achievement, dx_score,
       combo_flag, sync_flag, fast_count, late_count, provider_record_id, playlog_detail,
       source, claimed_source, fetched_by, verification, entry_method, source_account_id,
       import_job_id, raw_payload_sha256, fetched_at, revision, created_at)
     SELECT $1, $2, p.sheet_id, p.played_at, p.track, p.place_name, p.region, p.achievement, p.dx_score,
       p.combo_flag, p.sync_flag, p.fast_count, p.late_count, p.provider_record_id, p.playlog_detail,
       p.source, p.claimed_source, p.fetched_by, p.verification, p.entry_method, p.source_account_id,
       p.import_job_id, p.raw_payload_sha256, p.fetched_at, p.revision, $3
     FROM jsonb_to_recordset($4::jsonb) AS p(
       sheet_id text, played_at timestamptz, track smallint, place_name text, region text,
       achievement integer, dx_score integer, combo_flag text, sync_flag text,
       fast_count integer, late_count integer, provider_record_id text, playlog_detail jsonb,
       source text, claimed_source text, fetched_by text, verification text, entry_method text,
       source_account_id text, import_job_id text, raw_payload_sha256 text, fetched_at timestamptz,
       revision bigint, ord integer)
     ORDER BY p.ord`,
    [
      save.id,
      save.userId,
      save.now,
      JSON.stringify(
        rows.map((row, ord) => ({
          ord,
          sheet_id: row.sheetId,
          played_at: row.playedAt.toISOString(),
          track: row.track,
          place_name: row.placeName,
          region: row.region,
          achievement: row.achievement,
          dx_score: row.dxScore,
          combo_flag: row.comboFlag,
          sync_flag: row.syncFlag,
          fast_count: row.fastCount,
          late_count: row.lateCount,
          provider_record_id: row.providerRecordId,
          playlog_detail: row.playlogDetail,
          source: row.source,
          claimed_source: row.claimedSource,
          fetched_by: row.fetchedBy,
          verification: row.verification,
          entry_method: row.entryMethod,
          source_account_id: row.sourceAccountId,
          import_job_id: row.importJobId,
          raw_payload_sha256: row.rawPayloadSha256,
          fetched_at: row.fetchedAt ? row.fetchedAt.toISOString() : null,
          revision: row.revision,
        })),
      ),
    ],
  )

const updatePlaylogBatch = (database: DatabaseService, save: LockedSave, rows: StoredPlaylogState[]) =>
  database.raw(
    'CloudSave.updatePlaylogs',
    `UPDATE score_playlogs AS p SET
       place_name = u.place_name,
       region = u.region,
       dx_score = u.dx_score,
       combo_flag = u.combo_flag,
       sync_flag = u.sync_flag,
       fast_count = u.fast_count,
       late_count = u.late_count,
       provider_record_id = u.provider_record_id,
       playlog_detail = u.playlog_detail,
       source = u.source,
       claimed_source = u.claimed_source,
       fetched_by = u.fetched_by,
       verification = u.verification,
       entry_method = u.entry_method,
       source_account_id = u.source_account_id,
       import_job_id = u.import_job_id,
       raw_payload_sha256 = u.raw_payload_sha256,
       fetched_at = u.fetched_at,
       revision = u.revision
     FROM jsonb_to_recordset($2::jsonb) AS u(
       id bigint, place_name text, region text, dx_score integer, combo_flag text, sync_flag text,
       fast_count integer, late_count integer, provider_record_id text, playlog_detail jsonb,
       source text, claimed_source text, fetched_by text, verification text, entry_method text,
       source_account_id text, import_job_id text, raw_payload_sha256 text, fetched_at timestamptz,
       revision bigint)
     WHERE p.id = u.id AND p.save_id = $1`,
    [
      save.id,
      JSON.stringify(
        rows.map((row) => ({
          id: row.id,
          place_name: row.placeName,
          region: row.region,
          dx_score: row.dxScore,
          combo_flag: row.comboFlag,
          sync_flag: row.syncFlag,
          fast_count: row.fastCount,
          late_count: row.lateCount,
          provider_record_id: row.providerRecordId,
          playlog_detail: row.playlogDetail,
          source: row.source,
          claimed_source: row.claimedSource,
          fetched_by: row.fetchedBy,
          verification: row.verification,
          entry_method: row.entryMethod,
          source_account_id: row.sourceAccountId,
          import_job_id: row.importJobId,
          raw_payload_sha256: row.rawPayloadSha256,
          fetched_at: row.fetchedAt ? row.fetchedAt.toISOString() : null,
          revision: row.revision,
        })),
      ),
    ],
  )

function clientPlaylogSource(item: PlaylogUploadItem): ScoreSource {
  if (item.entryMethod === 'keypad' || item.entryMethod === 'photo') return 'manual'
  if (item.entryMethod === 'migration') return 'legacy-local'
  if (item.claimedSource && isClientImportSource(item.claimedSource)) return item.claimedSource
  return 'dxrating-json'
}

/** Uploads client-reported playlogs into a save under `FOR UPDATE` lock. */
export const uploadPlaylogs = (
  database: DatabaseService,
  userId: string,
  saveId: string,
  items: readonly PlaylogUploadItem[],
  catalog: SongCatalog | null,
) =>
  saveTransaction(database, () =>
    Effect.gen(function* () {
      const save = yield* lockSave(database, userId, saveId)
      const candidates: PlaylogCandidate[] = items.map((item) => {
        const placeName = item.placeName?.trim() || null
        return {
          sheetId: item.sheetId,
          playedAt: new Date(item.playedAt),
          track: item.track ?? null,
          placeName,
          region: item.region ?? null,
          achievement: item.achievement,
          dxScore: item.dxScore ?? null,
          comboFlag: item.comboFlag ?? null,
          syncFlag: item.syncFlag ?? null,
          fastCount: item.fastCount ?? null,
          lateCount: item.lateCount ?? null,
          providerRecordId: item.providerRecordId ?? null,
          playlogDetail: item.playlogDetail ?? null,
          source: clientPlaylogSource(item),
          claimedSource: item.claimedSource ?? null,
          fetchedBy: 'client',
          verification: 'client_reported',
          entryMethod: item.entryMethod,
          sourceAccountId: item.sourceAccountId ?? null,
          importJobId: null,
          rawPayloadSha256: null,
          fetchedAt: item.fetchedAt ? new Date(item.fetchedAt) : null,
        }
      })
      return yield* applyPlaylogs(database, save, candidates, catalog)
    }),
  )

/** Pulls playlogs changed after `since` (ordered by `revision`), in a `REPEATABLE READ` snapshot. */
export const pullPlaylogChanges = (
  database: DatabaseService,
  userId: string,
  saveId: string,
  since: number,
  limit: number,
) =>
  database.transaction(() =>
    Effect.gen(function* () {
      yield* database.raw('CloudSave.playlogsRepeatableRead', 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      const save = yield* findSave(database, userId, saveId)
      const playlogRevision = Number(save.playlog_revision)
      const { rows } = yield* database.raw<PlaylogRow>(
        'CloudSave.pullPlaylogChanges',
        `SELECT ${PLAYLOG_COLUMNS} FROM score_playlogs
         WHERE save_id = $1 AND revision > $2
         ORDER BY revision LIMIT $3`,
        [saveId, since, limit + 1],
      )
      const hasMore = rows.length > limit
      const playlogs = rows.slice(0, limit).map(toPlaylogDTO)
      const nextSince = hasMore ? playlogs[playlogs.length - 1]!.revision : playlogRevision
      return {
        playlogs,
        nextSince,
        hasMore,
        playlogRevision,
      } satisfies PlaylogChangesDTO
    }),
  )

/** Latest `played_at` among server-verified maimai NET playlogs on a save, or `null` when none exist. */
export const latestNetPlaylogAt = (database: DatabaseService, saveId: string) =>
  Effect.map(
    database.raw<{ latest: Date | null }>(
      'CloudSave.latestNetPlaylogAt',
      `SELECT max(played_at) AS latest FROM score_playlogs
       WHERE save_id = $1 AND source IN ('maimai-net-jp', 'maimai-net-intl')`,
      [saveId],
    ),
    ({ rows }) => rows[0]?.latest ?? null,
  )