import { canonicalJson } from '@gekichumai/api-contract'
import type { ImportRecord, ImportRecordInput } from '@gekichumai/api-contract'
import type { ImportJobDTO, ImportResultDTO, SaveDTO } from '@/lib/serverTypes'
import { isPublicSheetId } from '@gekichumai/maimai-domain'
import type { SheetIdentity } from '@gekichumai/maimai-domain'
import type { PlayEntry } from '../../components/rating/RatingCalculatorAddEntryForm'
import { migrateLegacyImportEntries, RATING_ENTRIES_STORAGE_KEY } from '../../catalog/savedDataMigration'
import type { Region } from '../context/AppContext'
import {
  chunkImportRecords,
  chunkPayloadSha256,
  entriesToImportRecords,
  importedCount,
  importInProgressJobId,
  isRetryableImportError,
  NothingToImportError,
  ServerImportFailedError,
  sha256Hex,
} from './cloudImports'
import { collapseScoreRecordList, type InternalLevelResolver } from './collapseScoreRecords'
import { playEntryToScoreRecord } from './LocalScoreRepository'
import type { ScoreRecord } from './ScoreRepository'

/**
 * The first sign-in migration of the web (meta#17, design §10, the revised #183): the visitor's local save goes to a
 * cloud save, only when they ask for it ("Back up to cloud"), never on its own.
 *
 * - No cloud save yet: `POST /saves` (idempotent through `clientProfileKey: 'web-local'`), then `client-imports`
 *   (`source: 'legacy-local'`, `trigger: 'migration'`, key `migrate-<deviceId>-web-local-<tag>-<nonce>`), chunked. Every record is
 *   `client_reported` and claims the provider its entry names; the server sets the entry method (§10.3).
 * - A cloud save another device already made: merge into it the same way (the default), use the cloud save only, or,
 *   after a second confirmation, replace it with this device's save (`/replace` with `ifRevision`).
 *
 * Before anything is sent, the local save is copied to `rating-calculator-entries.pre-cloud-backup` (kept 30 days,
 * like the `.legacy-backup` of the sheet ID migration); the local save itself stays, as the save used when signed
 * out. Every step can run again: a retry of the same upload reuses its keys, and a failure leaves nothing to clean up
 * (§10.6).
 */

/** The `clientProfileKey` of the web's one local save */
export const WEB_LOCAL_PROFILE_KEY = 'web-local'
export const CLOUD_BACKUP_STORAGE_KEY = `${RATING_ENTRIES_STORAGE_KEY}.pre-cloud-backup`
export const CLOUD_BACKUP_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** A random ID of this browser, for the migration's idempotency key; never sent anywhere else */
export const DEVICE_ID_STORAGE_KEY = 'dxr-device-id'

export type MigrationMode = 'fresh' | 'merge' | 'cloud-only' | 'replace'

/**
 * What a write hands the route that sends it. The migration checks the account before each write, but sending can
 * still wait (the private client loads on first use): the route calls {@link beforeSend} as the last step before the
 * request leaves, and gives {@link signal} to the request, so a cancelled migration or a session switched to another
 * account in the meantime sends nothing.
 */
export interface MigrationWriteGuard {
  signal?: AbortSignal
  /**
   * The account the write is for, sent as `X-DXRating-Expected-User`: the server refuses the write (409
   * `ACCOUNT_MISMATCH`, read as {@link MigrationCancelledError}) when the session became another account after
   * {@link beforeSend}, which a check in the browser cannot rule out
   */
  expectedUserId: string
  /** Throws {@link MigrationCancelledError} when the migration was cancelled or the session is another account now */
  beforeSend(): Promise<void>
}

/**
 * The routes the migration uses; the private API client, or a fake in tests and the demo. Each request names the
 * account it is for (`userId`, or the guard's `expectedUserId`), and the server refuses it for another one (§10).
 */
export interface CloudMigrationApi {
  listSaves(userId: string): Promise<readonly SaveDTO[]>
  createSave(
    input: { name: string; region: Region; clientProfileKey: string },
    guard: MigrationWriteGuard,
  ): Promise<SaveDTO>
  clientImport(
    input: {
      id: string
      idempotencyKey: string
      source: 'legacy-local'
      trigger: 'migration'
      rawPayloadSha256: string | null
      chunkIndex: number
      chunkCount: number
      records: ImportRecord[]
    },
    guard: MigrationWriteGuard,
  ): Promise<ImportResultDTO>
  replace(
    input: {
      id: string
      ifRevision: number
      idempotencyKey: string
      source: 'legacy-local'
      /** Valid records, then `{ sheetId }` for each chart whose local entries could not be converted (`held`) */
      records: ImportRecordInput[]
    },
    guard: MigrationWriteGuard,
  ): Promise<ImportResultDTO>
  getImportJob(jobId: string, userId: string): Promise<ImportJobDTO>
  /**
   * The account the browser's session belongs to now, asked of the server (not a cached session): every write
   * request carries the current session cookie, which another tab may have switched to another account
   */
  currentUserId?(): Promise<string | null>
}

// --- This device ---

/** This browser's random ID, created on first use (the migration's idempotency key needs one per device) */
export function getDeviceId(storage: Storage | null): string {
  try {
    const stored = storage?.getItem(DEVICE_ID_STORAGE_KEY)
    if (stored && /^[\w-]{8,64}$/.test(stored)) return stored
  } catch {
    // A refused storage: a fresh ID for this page
  }
  const id = randomId()
  try {
    storage?.setItem(DEVICE_ID_STORAGE_KEY, id)
  } catch {
    // Retries on this page still reuse it through the caller
  }
  return id
}

function randomId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The upload attempt this browser is on (its content tag and nonce), so a retry resumes it (§10.6) */
export const MIGRATION_ATTEMPT_STORAGE_KEY = 'dxr-cloud-migration-attempt'

/**
 * The key of the migration upload: `migrate-<deviceId>-web-local-<tag>-<nonce>`, where the tag hashes the target save's ID
 * and every record sent. A retry of the same upload reuses it (and resumes its chunks); a migration into another
 * save (the first one was deleted) or with other records is a new import. `nonce`: random per backup the user
 * starts (see `resumeAttempt`), and new again when the same upload starts over after its earlier job ended without
 * finishing (abandoned after an interruption).
 */
export const migrationImportKey = (deviceId: string, tag: string, nonce: string | null) =>
  `migrate-${deviceId}-${WEB_LOCAL_PROFILE_KEY}-${tag}${nonce ? `-${nonce}` : ''}`

/**
 * The key of a "replace the cloud save" from this device, of that save with these records (`tag`, a hash of the
 * save's ID and every record sent) at the revision the user confirmed: a retry of the same confirmation reuses it; a
 * confirmation over a newer revision, over another save, or with other records is a new request. The records are
 * in it because a replace that changes nothing leaves the revision as it was: without them, other records confirmed
 * at that revision would replay the earlier job and never be applied
 */
export const migrationReplaceKey = (deviceId: string, tag: string, ifRevision: number) =>
  `migrate-replace-${deviceId}-${WEB_LOCAL_PROFILE_KEY}-${tag}-r${ifRevision}`

/** 16 hex characters identifying `text` in a key: SHA-256 where available, else two FNV-1a hashes */
export async function migrationKeyTag(text: string): Promise<string> {
  const sha = await sha256Hex(text)
  if (sha) return sha.slice(0, 16)
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b ^ code, 0x811c9dc5) >>> 0
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

interface MigrationAttempt {
  tag: string
  /** `null` only in an attempt stored before every attempt had one; it is still resumed as it is */
  nonce: string | null
  /** The attempt's job succeeded: a later run with the same tag is a new request, not a retry of this one */
  done?: boolean
}

/**
 * The attempt of this upload: the stored one while it has this tag and is unfinished (a retry resumes its key and
 * its chunks), else a new one under a fresh random nonce. So every new backup the user starts is uploaded, never
 * answered with an older job, even when its records equal those of an earlier attempt that is no longer the stored
 * one (A, then B, then A again): the save may have lost records since, by a delete or a replace from another device.
 */
function resumeAttempt(storage: Storage | null, tag: string): MigrationAttempt {
  try {
    const parsed = JSON.parse(storage?.getItem(MIGRATION_ATTEMPT_STORAGE_KEY) ?? 'null') as Partial<MigrationAttempt>
    if (
      parsed?.tag === tag &&
      !parsed.done &&
      (parsed.nonce === null || (typeof parsed.nonce === 'string' && /^\w{1,16}$/.test(parsed.nonce)))
    ) {
      return { tag, nonce: parsed.nonce }
    }
  } catch {
    // Unreadable: a new attempt
  }
  const attempt: MigrationAttempt = { tag, nonce: newNonce() }
  saveAttempt(storage, attempt)
  return attempt
}

function saveAttempt(storage: Storage | null, attempt: MigrationAttempt) {
  try {
    storage?.setItem(MIGRATION_ATTEMPT_STORAGE_KEY, JSON.stringify(attempt))
  } catch {
    // A refused storage: this page still uses it
  }
}

const newNonce = () => randomId().replace(/-/g, '').slice(0, 8)

// --- The local backup ---

interface CloudBackup {
  /** Device clock, ISO 8601 */
  backedUpAt: string
  /** The value of `rating-calculator-entries` as it was, verbatim */
  value: string
}

function readCloudBackup(storage: Storage): CloudBackup | null {
  try {
    const stored = storage.getItem(CLOUD_BACKUP_STORAGE_KEY)
    if (!stored) return null
    const parsed = JSON.parse(stored) as Partial<CloudBackup>
    if (typeof parsed.backedUpAt !== 'string' || typeof parsed.value !== 'string') return null
    return { backedUpAt: parsed.backedUpAt, value: parsed.value }
  } catch {
    return null
  }
}

const isExpired = (backup: CloudBackup, now: number) => {
  const time = Date.parse(backup.backedUpAt)
  return !Number.isFinite(time) || now - time >= CLOUD_BACKUP_TTL_MS
}

/**
 * Copies the local save to {@link CLOUD_BACKUP_STORAGE_KEY} with the time, once: a retry keeps the first copy, as
 * `backUpBeforeMigration` does, until it expires. An empty local save needs none. Never throws (a full storage must
 * not block the migration; the local save itself is never touched).
 */
export function backUpLocalSaveBeforeCloud(storage: Storage | null, now: number = Date.now()): boolean {
  if (!storage) return false
  try {
    const value = storage.getItem(RATING_ENTRIES_STORAGE_KEY)
    if (value === null) return false
    const existing = readCloudBackup(storage)
    if (existing && !isExpired(existing, now)) return true
    const backup: CloudBackup = {
      backedUpAt: new Date(now).toISOString(),
      value,
    }
    storage.setItem(CLOUD_BACKUP_STORAGE_KEY, JSON.stringify(backup))
    return true
  } catch {
    return false
  }
}

/** Removes the backup once it is 30 days old (or unreadable); run on every page load */
export function pruneExpiredCloudBackup(storage: Storage | null, now: number = Date.now()) {
  if (!storage) return
  try {
    if (storage.getItem(CLOUD_BACKUP_STORAGE_KEY) === null) return
    const backup = readCloudBackup(storage)
    if (!backup || isExpired(backup, now)) storage.removeItem(CLOUD_BACKUP_STORAGE_KEY)
  } catch {
    // Nothing to prune
  }
}

// --- Matching ---

/**
 * The cloud save the local save belongs to (§10.2): the one made from the web's local save (`clientProfileKey`),
 * else one of the same region (the most recently updated). `null`: none, the migration creates one.
 */
export function findMigrationTarget(saves: readonly SaveDTO[], region: Region): SaveDTO | null {
  const byKey = saves.find((save) => save.clientProfileKey === WEB_LOCAL_PROFILE_KEY)
  if (byKey) return byKey
  const sameRegion = saves
    .filter((save) => save.region === region)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
  return sameRegion[0] ?? null
}

// --- The records ---

/** Never read: the collapse keeps the identity of a record without looking at it */
const UNREAD_IDENTITY = Object.freeze({}) as SheetIdentity

/**
 * The records of the migration upload: one per chart, with the values the local save shows for it. Duplicate
 * entries of a chart are collapsed as the rating calculator reads them (`collapseScoreRecordList`, as
 * `LocalScoreRepository.list` does): the higher achievement, the stronger combo and sync flags and the higher DX
 * score each on their own, and the best 50 hint the calculator keeps (a Diving-Fish one, ranked by the record that
 * carries it, under `resolveInternalLevel`). A chart with one entry is sent as `entriesToImportRecords` makes it.
 *
 * Provenance is never elevated by the collapse: the collapsed record claims a provider (and a provider record ID)
 * only when every entry of the chart claims the same one; when they differ, or some claim none, it claims none.
 * `skipped` counts what `entriesToImportRecords` skips or the server would reject; such an entry takes no part in
 * the collapse, as it would not be sent.
 */
export function migrationImportRecords(
  entries: readonly PlayEntry[],
  resolveInternalLevel?: InternalLevelResolver | null,
): { records: ImportRecord[]; skipped: number; held: string[] } {
  const plan = { source: 'legacy-local', claimedSource: null } as const
  const bySheetId = new Map<string, { entry: PlayEntry; record: ImportRecord }[]>()
  let skipped = 0
  // Charts with a local entry that could not be converted (an out-of-range DX score…)
  const droppedSheets = new Set<string>()
  for (const entry of entries) {
    const converted = entriesToImportRecords([entry], plan)
    skipped += converted.skipped + converted.rejected
    const record = converted.records[0]
    if (!record) {
      if (typeof entry.sheetId === 'string' && isPublicSheetId(entry.sheetId)) droppedSheets.add(entry.sheetId)
      continue
    }
    const rows = bySheetId.get(record.sheetId)
    if (rows) rows.push({ entry, record })
    else bySheetId.set(record.sheetId, [{ entry, record }])
  }

  const records: ImportRecord[] = []
  for (const [sheetId, rows] of bySheetId) {
    if (rows.length === 1) {
      records.push(rows[0]!.record)
      continue
    }
    const scoreRecords = rows.map(({ entry, record }): ScoreRecord => {
      const local = playEntryToScoreRecord(entry, () => UNREAD_IDENTITY)
      return {
        sheetId,
        identity: UNREAD_IDENTITY,
        achievement: record.achievement,
        achievementRate: entry.achievementRate,
        comboFlag: record.comboFlag,
        syncFlag: record.syncFlag,
        dxScore: record.dxScore ?? null,
        // The hint the calculator honours (Diving-Fish only), not every provider's
        best50Bucket: local?.best50Bucket ?? null,
        provenance: null,
      }
    })
    const collapsed = collapseScoreRecordList(scoreRecords, resolveInternalLevel).get(sheetId)!
    const shared = <K extends 'claimedSource' | 'providerRecordId'>(key: K) => {
      const first = rows[0]!.record[key] ?? null
      return rows.every(({ record }) => (record[key] ?? null) === first) ? first : null
    }
    records.push({
      sheetId,
      achievement: collapsed.achievement,
      comboFlag: collapsed.comboFlag,
      syncFlag: collapsed.syncFlag,
      dxScore: collapsed.dxScore,
      best50Bucket: collapsed.best50Bucket,
      providerRecordId: shared('providerRecordId'),
      claimedSource: shared('claimedSource'),
    })
  }
  // A replace deletes every chart it does not name: these are named (and rejected by the server, which keeps a chart
  // a rejected item names) so a local entry that could not be converted never deletes its chart from the cloud save
  const held = [...droppedSheets].filter((sheetId) => !bySheetId.has(sheetId)).sort()
  return { records, skipped, held }
}

// --- Running it ---

/** The cloud save changed after the user looked at it: `/replace` answered 412 with its current revision */
export class MigrationConflictError extends Error {
  constructor(readonly revision: number | null) {
    super('The cloud save changed since it was loaded')
    this.name = 'MigrationConflictError'
  }
}

/**
 * The migration stopped before its next request: the dialog closed, or the session is no longer the account that
 * started it (signed out, or another account signed in, maybe in another tab)
 */
export class MigrationCancelledError extends Error {
  constructor() {
    super('The migration was cancelled')
    this.name = 'MigrationCancelledError'
  }
}

/** `POST /saves` answered 409: the user has as many saves as allowed */
export class SaveLimitError extends Error {
  constructor() {
    super('The cloud save limit is reached')
    this.name = 'SaveLimitError'
  }
}

export interface MigrationOptions {
  api: CloudMigrationApi
  /** The local save's entries */
  entries: readonly PlayEntry[]
  mode: MigrationMode
  /** `fresh`: the new save's region (AppContext) and name (localized) */
  region: Region
  name: string
  /** `merge`, `cloud-only`, `replace`: the existing save */
  target?: SaveDTO | null
  deviceId: string
  storage: Storage | null
  /**
   * The account that started the migration, named in every request it sends. With
   * {@link CloudMigrationApi.currentUserId}, every write first checks that the session is still this account, and the
   * migration stops ({@link MigrationCancelledError}) otherwise
   */
  userId: string
  /** Aborted when the migration must stop (the dialog closed, the session changed): no request is sent after it */
  signal?: AbortSignal
  now?: () => number
  /** The first wait before a request is sent again; doubles each time, 1 s by default */
  retryDelayMs?: number
  /** How often a running job is polled, 2 s by default */
  pollIntervalMs?: number
  /**
   * Moves entries still on legacy sheet IDs to public ones before they are uploaded (the local save migrates its own
   * copy as it reads them, once the complete catalog has loaded, which may be after the user asked for the backup);
   * {@link migrateLegacyImportEntries} by default, which loads nothing when no entry is on a legacy ID
   */
  migrateLegacyEntries?: (entries: PlayEntry[]) => Promise<PlayEntry[]>
  /**
   * The internal level of a chart under the selected version (the rating calculator's resolver), to pick the best 50
   * hint of duplicate entries as the calculator does; without it, the calculator's fallback order for an unknown level
   */
  resolveInternalLevel?: InternalLevelResolver | null
}

export interface MigrationOutcome {
  /** The save to make active */
  saveId: string
  /** Records the cloud save holds from this upload, as the job reports them (0 for `cloud-only`) */
  uploaded: number
  /**
   * Entries left out: on this device (no public sheet ID, no valid achievement, a value the server would reject)
   * and by the server (rejected, an unknown chart, a chart deleted in the cloud save, a full save)
   */
  skipped: number
  job: ImportJobDTO | null
}

/** What the job did not keep of the upload */
const serverOmissions = (job: ImportJobDTO) =>
  job.counts.rejected + job.counts.skippedDeleted + job.counts.skippedUnknownSheet + (job.counts.skippedMasked ?? 0)

const ATTEMPTS = 3
/** How long a running import of the save is waited for */
const JOB_WAIT_MS = 16 * 60_000

const delay = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new MigrationCancelledError())
    const onAbort = () => {
      clearTimeout(timer)
      reject(new MigrationCancelledError())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && key in value ? (value as Record<string, unknown>)[key] : undefined

const isSaveLimit = (error: unknown) =>
  (field(error, 'status') === 409 || field(error, 'code') === 'CONFLICT') &&
  field(field(error, 'data'), 'reason') === 'SAVE_LIMIT'

const isPreconditionFailed = (error: unknown) =>
  field(error, 'status') === 412 || field(error, 'code') === 'PRECONDITION_FAILED'

/**
 * Runs the migration the user chose. Throws {@link NothingToImportError} before anything is sent when no entry can
 * be uploaded, {@link SaveLimitError}, {@link MigrationConflictError} (replace only), or the request's error.
 */
export async function runCloudMigration(options: MigrationOptions): Promise<MigrationOutcome> {
  const { api, mode, storage, signal } = options
  const now = options.now ?? Date.now
  const retryDelayMs = options.retryDelayMs ?? 1_000

  const ensureActive = () => {
    if (signal?.aborted) throw new MigrationCancelledError()
  }
  /** Before a write: the migration still runs, and the session is still the account that started it */
  const ensureSameAccount = async () => {
    ensureActive()
    if (!api.currentUserId) return
    const current = await api.currentUserId()
    ensureActive()
    if (current !== options.userId) throw new MigrationCancelledError()
  }

  const guard: MigrationWriteGuard = { signal, beforeSend: ensureSameAccount, expectedUserId: options.userId }

  const withRetries = async <T>(
    request: (guard: MigrationWriteGuard) => Promise<T>,
    { write = false } = {},
  ): Promise<T> => {
    for (let attempt = 1; ; attempt++) {
      if (write) await ensureSameAccount()
      else ensureActive()
      try {
        return await request(guard)
      } catch (error) {
        const retry = isRetryableImportError(error)
        if (!retry.retry || attempt >= ATTEMPTS) throw error
        await delay(retry.afterMs ?? retryDelayMs * 2 ** (attempt - 1), signal)
      }
    }
  }

  const waitForJob = async (jobId: string): Promise<ImportJobDTO> => {
    const deadline = now() + JOB_WAIT_MS
    for (;;) {
      const job = await withRetries(() => api.getImportJob(jobId, options.userId))
      if (job.status !== 'running') return job
      if (now() > deadline) throw new ServerImportFailedError('abandoned', job)
      await delay(options.pollIntervalMs ?? 2_000, signal)
    }
  }

  // Before anything else: whatever happens next, the local save as it was is kept for 30 days
  backUpLocalSaveBeforeCloud(storage, now())

  if (mode === 'cloud-only') {
    if (!options.target) throw new Error('No cloud save to use')
    return { saveId: options.target.id, uploaded: 0, skipped: 0, job: null }
  }

  const migrateLegacy = options.migrateLegacyEntries ?? migrateLegacyImportEntries
  const entries = await migrateLegacy([...options.entries])
  ensureActive()
  const { records, skipped, held } = migrationImportRecords(entries, options.resolveInternalLevel)
  if (records.length === 0) throw new NothingToImportError(skipped)

  // The same records in any order are the same upload: keys and chunks both use this one order, so a key always
  // names the same contents (the server replays a key it already received)
  const bySheetId = [...records].sort((a, b) => (a.sheetId < b.sheetId ? -1 : a.sheetId > b.sheetId ? 1 : 0))

  if (mode === 'replace') {
    const target = options.target
    if (!target) throw new Error('No cloud save to replace')
    const replaceRecords: ImportRecordInput[] = [...bySheetId, ...held.map((sheetId) => ({ sheetId }))]
    const replaceTag = await migrationKeyTag(`${target.id}\n${canonicalJson(replaceRecords)}`)
    try {
      const result = await withRetries(
        (guard) =>
          api.replace(
            {
              id: target.id,
              ifRevision: target.revision,
              idempotencyKey: migrationReplaceKey(options.deviceId, replaceTag, target.revision),
              source: 'legacy-local',
              records: replaceRecords,
            },
            guard,
          ),
        { write: true },
      )
      if (result.job.status === 'failed')
        throw new ServerImportFailedError(result.job.errorCode ?? 'failed', result.job)
      return {
        saveId: target.id,
        uploaded: importedCount(result.job.counts),
        // The held charts were counted here already; the server's rejection of them is not a second omission
        skipped: skipped + Math.max(0, serverOmissions(result.job) - held.length),
        job: result.job,
      }
    } catch (error) {
      if (isPreconditionFailed(error)) {
        const revision = Number(field(field(error, 'data'), 'revision'))
        throw new MigrationConflictError(Number.isInteger(revision) ? revision : null)
      }
      throw error
    }
  }

  let saveId: string
  if (mode === 'merge') {
    if (!options.target) throw new Error('No cloud save to merge into')
    saveId = options.target.id
  } else {
    try {
      // Idempotent: a retry, or another tab doing the same, gets the save the first request made
      const save = await withRetries(
        (guard) =>
          api.createSave(
            { name: options.name, region: options.region, clientProfileKey: WEB_LOCAL_PROFILE_KEY },
            guard,
          ),
        { write: true },
      )
      saveId = save.id
    } catch (error) {
      if (isSaveLimit(error)) throw new SaveLimitError()
      throw error
    }
  }

  const attempt = resumeAttempt(storage, await migrationKeyTag(`${saveId}\n${canonicalJson(bySheetId)}`))

  /** Sends every chunk under the attempt's key; stops early when the key's job already ended (a replay) */
  const upload = async (): Promise<ImportJobDTO> => {
    const idempotencyKey = migrationImportKey(options.deviceId, attempt.tag, attempt.nonce)
    const envelope = { id: saveId, idempotencyKey, source: 'legacy-local', trigger: 'migration', sourceAccountId: null }
    const chunks = chunkImportRecords(bySheetId, envelope)
    const hashes = await Promise.all(chunks.map((chunk) => chunkPayloadSha256(chunk)))
    let job: ImportJobDTO | null = null
    for (const [chunkIndex, chunk] of chunks.entries()) {
      for (let tries = 1; ; tries++) {
        try {
          const result = await withRetries(
            (guard) =>
              api.clientImport(
                {
                  id: saveId,
                  idempotencyKey,
                  source: 'legacy-local',
                  trigger: 'migration',
                  rawPayloadSha256: hashes[chunkIndex] ?? null,
                  chunkIndex,
                  chunkCount: chunks.length,
                  records: chunk,
                },
                guard,
              ),
            { write: true },
          )
          job = result.job
          break
        } catch (error) {
          // Another import of the save is running (another tab, another device): wait for it, then send this chunk
          const running = importInProgressJobId(error)
          if (!running || tries >= ATTEMPTS) throw error
          await waitForJob(running)
        }
      }
      if (job.status !== 'running') break
    }
    if (job!.status === 'running') job = await waitForJob(job!.id)
    return job!
  }

  let job = await upload()
  if (job.status === 'failed') {
    // The key's job ended unfinished (an interrupted upload abandoned by the server): start this upload over under
    // a new key, once; merging keeps the best, so records the old job applied are harmless to send again
    attempt.nonce = newNonce()
    saveAttempt(storage, attempt)
    job = await upload()
  }
  if (job.status === 'failed') throw new ServerImportFailedError(job.errorCode ?? 'failed', job)
  saveAttempt(storage, { ...attempt, done: true })
  return { saveId, uploaded: importedCount(job.counts), skipped: skipped + serverOmissions(job), job }
}

/** A short code for analytics: never a message, an ID or a value */
export function migrationErrorCode(error: unknown): string {
  if (error instanceof MigrationConflictError) return 'conflict'
  if (error instanceof MigrationCancelledError) return 'cancelled'
  if (error instanceof SaveLimitError) return 'save_limit'
  if (error instanceof NothingToImportError) return 'nothing_to_import'
  if (error instanceof ServerImportFailedError) return error.code === 'abandoned' ? 'abandoned' : 'job_failed'
  if (error instanceof TypeError) return 'network'
  const status = field(error, 'status')
  if (typeof status === 'number') return `http_${status}`
  const code = field(error, 'code')
  return typeof code === 'string' && /^[A-Z_]{1,40}$/.test(code) ? code.toLowerCase() : 'unknown'
}