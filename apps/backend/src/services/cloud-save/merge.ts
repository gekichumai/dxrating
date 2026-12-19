import type { ImportCountsDTO, ImportRejectionDTO } from '@gekichumai/api-contract'
import {
  decideImportMerge,
  isPublicSheetId,
  type FetchedBy,
  type IncomingScoreRecord,
  type ScoreImportJob,
  type ScoreSource,
  type SongCatalog,
} from '@gekichumai/maimai-domain'
import { Effect } from 'effect'
import type { Database } from '../../db/index'
import { CloudSaveNotFound } from './errors'
import {
  canonicalSha256,
  EMPTY_COUNTS,
  finishImportJob,
  IMPORT_JOB_COLUMNS,
  toImportJobDTO,
  toMergeJob,
  type ImportJobRow,
} from './jobs'
import { applyPlaylogs, type PlaylogCandidate, type ServerPlaylogRecord } from './playlogs'
import { RecordWriter, toExistingRecord, WRITE_BATCH_SIZE, type LockedSave } from './records'
import { lockSave, saveTransaction } from './saves'

type DatabaseService = typeof Database.Service

/** One record of an import, already normalized and validated (`ImportRecordSchema`) */
export interface MergeRecord extends IncomingScoreRecord {
  sheetId: string
}

export interface MergeResult {
  counts: ImportCountsDTO
  /** The save's revision after the merge */
  revision: number
}

/**
 * Merges import records into a save (§5.3), the shared engine of server jobs, client jobs (PR 6) and migration. It
 * always merges: imports call it through {@link mergeOrShortCircuit}, which owns the content short-circuit.
 *
 * Runs inside the caller's transaction, which must hold the save `FOR UPDATE` ({@link lockSave}); `job` must be a
 * job of that save. Records are decided with `decideImportMerge` in payload order (a sheet listed twice is merged
 * twice: the second is decided against the first's result) and written in batches of at most 1000 rows per
 * statement, each bump taking the next revision. Events are written for effective changes only.
 *
 * Counts: `fetched` is the number of records; each record adds one to the key of its decision. A sheet ID that is not
 * a public sheet ID counts as `rejected` (normalizers should have dropped it), and so does a record of a new chart
 * once the save stores `CLOUD_SAVE_MAX_RECORDS_PER_SAVE` records.
 */
export const applyImportRecords = (
  database: DatabaseService,
  save: LockedSave,
  job: ScoreImportJob,
  records: readonly MergeRecord[],
) =>
  Effect.gen(function* () {
    const counts: ImportCountsDTO = { ...EMPTY_COUNTS, fetched: records.length }
    const writer = new RecordWriter(database, save)
    yield* writer.loadStoredCount()
    for (let offset = 0; offset < records.length; offset += WRITE_BATCH_SIZE) {
      const batch = records.slice(offset, offset + WRITE_BATCH_SIZE)
      const valid = batch.filter((record) => isPublicSheetId(record.sheetId))
      counts.rejected += batch.length - valid.length
      yield* writer.load(valid.map((record) => record.sheetId))
      for (const record of valid) {
        const before = writer.get(record.sheetId)
        const decision = decideImportMerge(before === null ? null : toExistingRecord(before), record, job)
        if (before === null && decision.next !== null && writer.remainingCapacity() === 0) {
          // the save is full (CLOUD_SAVE_MAX_RECORDS_PER_SAVE): a new chart is refused
          counts.rejected += 1
          continue
        }
        counts[decision.countKey] += 1
        if (decision.next === null) continue
        writer.apply(record.sheetId, {
          before,
          next: decision.next,
          bumpRevision: decision.bumpRevision,
          valueChanged: decision.valueChanged,
          liveDelta: decision.liveDelta,
          eventKind: decision.eventKind,
        })
      }
      yield* writer.flush()
    }
    yield* writer.finish()
    return { counts, revision: writer.revision } satisfies MergeResult
  })

/**
 * Why an import merged its records, or skipped the merge (the content short-circuit, §5.5). Tests assert the path,
 * so a test of one reason cannot pass through another.
 */
export type ImportMergePath =
  | { kind: 'skip'; reason: 'unchanged'; previousJobId: string }
  | {
      kind: 'merge'
      reason:
        | 'user-trigger' // a user-started import always merges, so it can revive records deleted since (§5.3 rule 2)
        | 'chunk' // one chunk of a multi-chunk upload is only part of the job's records
        | 'no-previous-job' // no earlier succeeded job of the same save, source and source account
        // the save changed since the previous job, or that job left no revision to reuse (a replace, a deletion
        // newer than the job, a tombstone purge since)
        | 'save-changed'
        | 'records-changed' // the save is unchanged, but the previous job merged other records (or stored no hash)
    }

/** What {@link mergeOrShortCircuit} did */
export interface ImportMergeOutcome {
  path: ImportMergePath
  /** `fetched` is the number of records; a skip counts every record `unchanged` */
  counts: ImportCountsDTO
  /** The short-circuit key of these records: the finished job stores it as `counts.recordsSha256` */
  recordsSha256: string
}

/**
 * Merges an import's records into a save ({@link applyImportRecords}), or skips the merge when nothing could change:
 * the one owner of the content short-circuit (§5.5).
 *
 * The key is the records themselves: `records` must be exactly what the merge gets, after the catalog resolved and
 * validated them (a catalog change can let through a chart or a score it rejected: meta#82, meta#102). The merge
 * is skipped when the latest succeeded job of the same save, source and source account stored the same records
 * hash (`counts.recordsSha256`), and the save has not changed since that job completed (its revision is still the
 * one the job recorded, `counts.saveRevision`). Any later write (a manual edit, another import) makes the full
 * merge run, as the domain rules may decide differently against the changed records. The cleanup's tombstone purge
 * drops `counts.saveRevision` from the save's jobs for the same reason. Only automatic and migration jobs, with all
 * of their records at once (`scope: 'job'`), take it: a user-started import still merges, so it can revive records
 * deleted since (§5.3 deletion rule 2).
 *
 * The job's upload payload hash (`raw_payload_sha256`) is provenance only: it is no part of the key. A skip writes
 * nothing, so the records keep the provenance of the last job that merged them (its `importJobId`, `fetchedAt` and
 * `rawPayloadSha256`), even when this job's payload differed: their "Fetched" date can be older than the latest fetch.
 */
export const mergeOrShortCircuit = (
  database: DatabaseService,
  save: LockedSave,
  job: ImportJobRow,
  records: readonly MergeRecord[],
  scope: 'job' | 'chunk',
) =>
  Effect.gen(function* () {
    const recordsSha256 = canonicalSha256(records)
    const path = yield* shortCircuitPath(database, save, job, recordsSha256, scope)
    const counts =
      path.kind === 'skip'
        ? { ...EMPTY_COUNTS, fetched: records.length, unchanged: records.length }
        : (yield* applyImportRecords(database, save, toMergeJob(job), records)).counts
    return { path, counts, recordsSha256 } satisfies ImportMergeOutcome
  })

const shortCircuitPath = (
  database: DatabaseService,
  save: LockedSave,
  job: ImportJobRow,
  recordsSha256: string,
  scope: 'job' | 'chunk',
) =>
  Effect.gen(function* () {
    if (job.trigger === 'user') return { kind: 'merge', reason: 'user-trigger' } satisfies ImportMergePath
    if (scope === 'chunk') return { kind: 'merge', reason: 'chunk' } satisfies ImportMergePath
    const { rows } = yield* database.raw<{ id: string; save_revision: string | null; records_sha256: string | null }>(
      'CloudSave.previousJobHash',
      `SELECT id, counts->>'saveRevision' AS save_revision, counts->>'recordsSha256' AS records_sha256
       FROM score_import_jobs
       WHERE save_id = $1 AND source = $2 AND source_account_id IS NOT DISTINCT FROM $3
         AND status = 'succeeded' AND id <> $4
       ORDER BY finished_at DESC NULLS LAST, started_at DESC LIMIT 1`,
      [job.save_id, job.source, job.source_account_id, job.id],
    )
    const previous = rows[0]
    if (previous === undefined) return { kind: 'merge', reason: 'no-previous-job' } satisfies ImportMergePath
    if (previous.save_revision === null || previous.save_revision !== String(save.revision)) {
      return { kind: 'merge', reason: 'save-changed' } satisfies ImportMergePath
    }
    if (previous.records_sha256 !== recordsSha256) {
      return { kind: 'merge', reason: 'records-changed' } satisfies ImportMergePath
    }
    return { kind: 'skip', reason: 'unchanged', previousJobId: previous.id } satisfies ImportMergePath
  }).pipe(Effect.map((path): ImportMergePath => path))

/** Whether any of `sheetIds` is a tombstone deleted at or after `since` (a deletion made while a job ran) */
export const hasDeletionSince = (database: DatabaseService, saveId: string, since: Date, sheetIds: readonly string[]) =>
  Effect.map(
    database.raw<{ found: boolean }>(
      'CloudSave.deletionSinceJobStart',
      `SELECT EXISTS (SELECT 1 FROM score_records
         WHERE save_id = $1 AND deleted_at >= $2 AND sheet_id = ANY($3::text[])) AS found`,
      [saveId, since, [...sheetIds]],
    ),
    ({ rows }) => rows[0]?.found === true,
  )

/**
 * Completes a running import job: in one transaction, locks the save, merges `records` (or short-circuits the same
 * records on an unchanged save, which writes no record, event or revision: {@link mergeOrShortCircuit}) and marks the
 * job `succeeded` with its counts.
 * `extraCounts` adds what the caller counted before merging (`skippedUnknownSheet`, `rejected`, and their share of
 * `fetched`).
 */
export const completeImportJob = (
  database: DatabaseService,
  input: {
    userId: string
    saveId: string
    jobId: string
    records: readonly MergeRecord[]
    extraCounts?: Partial<ImportCountsDTO>
    /** Impossible records the caller rejected before merging (meta#82); their count is in `extraCounts.rejected` */
    rejections?: readonly ImportRejectionDTO[]
    /** Recent plays from a server NET import (meta#121), stored as `verified` playlogs in the same transaction */
    playlogs?: readonly ServerPlaylogRecord[]
    catalog?: SongCatalog | null
  },
) =>
  saveTransaction(database, () =>
    Effect.gen(function* () {
      const save = yield* lockSave(database, input.userId, input.saveId)
      const { rows } = yield* database.raw<ImportJobRow>(
        'CloudSave.loadRunningJob',
        `SELECT ${IMPORT_JOB_COLUMNS} FROM score_import_jobs
         WHERE id = $1 AND save_id = $2 AND user_id = $3 AND status = 'running' FOR UPDATE`,
        [input.jobId, save.id, save.userId],
      )
      const jobRow = rows[0]
      if (!jobRow) return yield* new CloudSaveNotFound()

      const merged = yield* mergeOrShortCircuit(database, save, jobRow, input.records, 'job')
      if (input.playlogs && input.playlogs.length > 0) {
        const candidates: PlaylogCandidate[] = input.playlogs.map((playlog) => ({
          ...playlog,
          source: jobRow.source as ScoreSource,
          claimedSource: null,
          fetchedBy: jobRow.fetched_by as FetchedBy,
          verification: 'verified',
          entryMethod: 'import',
          sourceAccountId: jobRow.source_account_id,
          importJobId: jobRow.id,
          rawPayloadSha256: jobRow.raw_payload_sha256,
          fetchedAt: jobRow.fetched_at,
        }))
        yield* applyPlaylogs(database, save, candidates, input.catalog ?? null)
      }
      const counts = merged.counts
      // Whether the merge's decisions hold for a later identical job: not when it kept a deletion only because the
      // deletion is newer than this job (§5.3 rule 2), since a job that starts after it decides by score instead
      const reusable =
        counts.skippedDeleted === 0 ||
        !(yield* hasDeletionSince(
          database,
          save.id,
          jobRow.started_at,
          input.records.map((record) => record.sheetId),
        ))
      for (const [key, value] of Object.entries(input.extraCounts ?? {})) {
        counts[key as keyof ImportCountsDTO] += value ?? 0
      }
      const finished = yield* finishImportJob(database, jobRow.id, {
        status: 'succeeded',
        counts,
        // Without it, the next identical job runs the merge (see mergeOrShortCircuit)
        saveRevision: reusable ? save.revision : null,
        recordsSha256: merged.recordsSha256,
        rejections: input.rejections,
      })
      return { job: toImportJobDTO(finished!), revision: save.revision, path: merged.path }
    }),
  )