import {
  ImportRecordSchema,
  type ImportCountsDTO,
  type ImportRecordInput,
  type ImportRejectionDTO,
  type ImportResultDTO,
} from '@gekichumai/api-contract'
import type { ClientImportSource, ImportTrigger, SongCatalog } from '@gekichumai/maimai-domain'
import { Effect } from 'effect'
import type { Database } from '../../db/index'
import { CloudSaveBadRequest } from './errors'
import {
  canonicalSha256,
  countsOf,
  IMPORT_JOB_COLUMNS,
  startImportJob,
  toImportJobDTO,
  type ImportJobRow,
} from './jobs'
import { hasDeletionSince, mergeOrShortCircuit, type MergeRecord } from './merge'
import { lockSave, saveTransaction } from './saves'
import { rejectionFields, uploadRejection, validateUploadedRecord } from './validation'

type DatabaseService = typeof Database.Service

export interface ClientImportChunkInput {
  idempotencyKey: string
  source: ClientImportSource
  trigger: ImportTrigger
  sourceAccountId?: string | null
  fetchedAt?: string | null
  rawPayloadSha256?: string | null
  chunkIndex: number
  chunkCount: number
  records: readonly ImportRecordInput[]
}

/** Chunk progress, kept in the job's `counts` column next to the counts (never part of the job DTO) */
interface ChunkState {
  count: number
  /** sha256 of each received chunk's canonical records, by chunk index */
  received: Record<string, string>
  /**
   * A chunk kept a deletion only because it is newer than the job (§5.3 rule 2): the finished job then records no
   * save revision, so a later identical import runs the merge (see mergeOrShortCircuit)
   */
  timeBound?: boolean
}

const chunkStateOf = (counts: unknown): ChunkState | null => {
  const chunks = (counts as { chunks?: unknown } | null)?.chunks as ChunkState | undefined
  return chunks && typeof chunks.count === 'number' && typeof chunks.received === 'object' ? chunks : null
}

export interface ClientImportChunkResult {
  result: ImportResultDTO
  /** This chunk was already applied (or the job had ended): nothing was written */
  replayed: boolean
  /** The client sent a payload hash that differs from the one the server computed (logged, never stored) */
  hashMismatch: boolean
}

/**
 * Applies one chunk of a client upload (design §7.3), in its own transaction holding the save `FOR UPDATE`.
 *
 * - The job (`fetched_by='client'`, so every record is `client_reported`) is created by the first chunk that arrives
 *   with the idempotency key; later chunks repeat the key and find it. The key of another save or source is a 400.
 * - Each chunk is applied once: a chunk the job already received, or any chunk of a job that ended, is a replay that
 *   answers the job as it is (a client resuming after a lost answer). Merging is "keep the best", so even a
 *   repeated application would be harmless.
 * - The job succeeds when its last missing chunk is applied (normally chunk `chunkCount - 1`); counts add up over
 *   the chunks.
 * - `raw_payload_sha256` is computed by the server: each record carries the hash of the canonical JSON of the chunk's
 *   accepted (validated) records; the job's is that hash for a single chunk, or the hash of the chunk hashes in
 *   order. The client's `rawPayloadSha256` is only compared with the chunk hash.
 * - The content short-circuit (§5.5, {@link mergeOrShortCircuit}) applies to single-chunk automatic and migration
 *   uploads, keyed on the chunk's accepted records.
 * - Records failing {@link ImportRecordSchema} (a bad sheet ID, an out-of-range value, a `demo` claim) count as
 *   `rejected`; the claimed provider of each record is stored as `claimed_source`.
 * - Records that break a hard score rule (meta#82, checked against `catalog`'s chart for the sheet ID) are rejected
 *   too, never clamped, and listed with their rules in the job's `rejections`, with `rejectionsTotal` counting them
 *   past the list's cap (both over all chunks; a replayed chunk adds nothing). Without a catalog, only the rules that
 *   need no chart data run.
 */
export const applyClientImportChunk = (
  database: DatabaseService,
  userId: string,
  saveId: string,
  input: ClientImportChunkInput,
  catalog: SongCatalog | null,
) =>
  saveTransaction(database, () =>
    Effect.gen(function* () {
      const save = yield* lockSave(database, userId, saveId)
      // Validate before hashing: only accepted, normalized records are hashed, so a malformed record (e.g. a value
      // nested past the canonical depth guard) is rejected alone instead of failing the chunk, and every replay of
      // the chunk hashes the same records
      const records: MergeRecord[] = []
      const rejections: ImportRejectionDTO[] = []
      let rejected = 0
      for (const item of input.records) {
        const rules = validateUploadedRecord(catalog, item, input.source)
        if (rules.length > 0) {
          rejected += 1
          rejections.push(uploadRejection(item.sheetId, rules))
          continue
        }
        const parsed = ImportRecordSchema.safeParse(item)
        if (parsed.success) records.push(parsed.data)
        else rejected += 1
      }
      const chunkSha = canonicalSha256(records)
      const hashMismatch = input.rawPayloadSha256 != null && input.rawPayloadSha256 !== chunkSha

      const started = yield* startImportJob(database, {
        userId,
        saveId: save.id,
        source: input.source,
        trigger: input.trigger,
        idempotencyKey: input.idempotencyKey,
        sourceAccountId: input.sourceAccountId ?? null,
        sourceAccountKind: input.sourceAccountId ? 'claimed' : null,
        fetchedAt: input.fetchedAt ? new Date(input.fetchedAt) : null,
        rawPayloadSha256: input.chunkCount === 1 ? chunkSha : null,
      })
      if (started.job.save_id !== save.id || started.job.source !== input.source) {
        return yield* new CloudSaveBadRequest({ message: 'The idempotency key belongs to another import' })
      }

      const { rows } = yield* database.raw<ImportJobRow>(
        'CloudSave.lockClientJob',
        `SELECT ${IMPORT_JOB_COLUMNS} FROM score_import_jobs WHERE id = $1 FOR UPDATE`,
        [started.job.id],
      )
      const job = rows[0]!
      const replay = (): ClientImportChunkResult => ({
        result: { job: toImportJobDTO(job), revision: save.revision },
        replayed: true,
        hashMismatch,
      })
      if (job.status !== 'running') return replay()

      const chunks: ChunkState = chunkStateOf(job.counts) ?? { count: input.chunkCount, received: {} }
      if (chunks.count !== input.chunkCount) {
        return yield* new CloudSaveBadRequest({ message: 'chunkCount differs from the earlier chunks of this import' })
      }
      if (chunks.received[String(input.chunkIndex)] !== undefined) return replay()

      let timeBound = chunks.timeBound === true
      // Each record's provenance names its chunk's hash
      const merged = yield* mergeOrShortCircuit(
        database,
        save,
        { ...job, raw_payload_sha256: chunkSha },
        records,
        input.chunkCount === 1 ? 'job' : 'chunk',
      )
      const counts: ImportCountsDTO = {
        ...merged.counts,
        fetched: input.records.length,
        rejected: merged.counts.rejected + rejected,
      }
      if (merged.counts.skippedDeleted > 0 && !timeBound) {
        timeBound = yield* hasDeletionSince(
          database,
          save.id,
          job.started_at,
          records.map((record) => record.sheetId),
        )
      }
      const previous = countsOf(job.counts)
      for (const key of Object.keys(counts) as (keyof ImportCountsDTO)[]) counts[key] += previous[key]

      const received = { ...chunks.received, [String(input.chunkIndex)]: chunkSha }
      const complete = Object.keys(received).length === chunks.count
      const finalSha = complete
        ? chunks.count === 1
          ? chunkSha
          : canonicalSha256(Array.from({ length: chunks.count }, (_, index) => received[String(index)]))
        : null
      const { rows: updated } = yield* database.raw<ImportJobRow>(
        'CloudSave.updateClientJob',
        `UPDATE score_import_jobs SET counts = $2::jsonb,
           status = CASE WHEN $3 THEN 'succeeded' ELSE status END,
           finished_at = CASE WHEN $3 THEN now() ELSE finished_at END,
           raw_payload_sha256 = COALESCE($4, raw_payload_sha256)
         WHERE id = $1 RETURNING ${IMPORT_JOB_COLUMNS}`,
        [
          job.id,
          // A finished job records the save revision it left behind, for the content short-circuit (§5.5)
          JSON.stringify({
            ...counts,
            chunks: { count: chunks.count, received, ...(timeBound ? { timeBound } : {}) },
            ...(complete && !timeBound ? { saveRevision: save.revision } : {}),
            // A single chunk is the whole upload: the next one compares its records with these
            ...(chunks.count === 1 ? { recordsSha256: merged.recordsSha256 } : {}),
            ...rejectionFields(job.counts, rejections),
          }),
          complete,
          finalSha,
        ],
      )
      return {
        result: { job: toImportJobDTO(updated[0]!), revision: save.revision },
        replayed: false,
        hashMismatch,
      } satisfies ClientImportChunkResult
    }),
  )