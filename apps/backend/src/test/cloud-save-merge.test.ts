import vectors from '@gekichumai/maimai-domain/test-vectors/score-merge.json' with { type: 'json' }
import { Effect, Result } from 'effect'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import { pullChanges } from '../services/cloud-save/changes'
import { runCloudSaveCleanup } from '../services/cloud-save/cleanup'
import { ImportInProgress } from '../services/cloud-save/errors'
import { canonicalSha256, startImportJob } from '../services/cloud-save/jobs'
import { applyImportRecords, type MergeRecord } from '../services/cloud-save/merge'
import { completeImportJob } from '../services/cloud-save/merge'
import { applyMutations } from '../services/cloud-save/mutations'
import { replaceRecords } from '../services/cloud-save/replace'
import { lockSave, saveTransaction } from '../services/cloud-save/saves'
import { deleteMutation, importRecords, runDatabase, sheetId, testPool } from './cloud-save-helpers'
import { cleanDatabase, setupTestServer, teardownTestServer } from './setup'

interface VectorProvenance {
  source: string
  claimedSource: string | null
  fetchedBy: string
  verification: string
  entryMethod: string
  sourceAccountId: string | null
  importJobId: string | null
  rawPayloadSha256: string | null
  fetchedAt: string | null
  editedFromJobId: string | null
}
interface VectorRecord {
  achievement: number
  comboFlag: string | null
  syncFlag: string | null
  dxScore: number | null
  best50Bucket: string | null
  providerRecordId: string | null
  provenance: VectorProvenance
}
interface Vector {
  name: string
  existing: (VectorRecord & { revision: number; deletedAt: string | null }) | null
  incoming: Record<string, unknown>
  job: {
    id: string
    source: string
    fetchedBy: string
    trigger: string
    startedAt: string
    fetchedAt: string | null
    rawPayloadSha256: string | null
    sourceAccountId: string | null
  }
  expected: {
    outcome: string
    countKey: string
    next: (VectorRecord & { deleted: boolean }) | null
    bumpRevision: boolean
    valueChanged: boolean
    liveDelta: number
    eventKind: string | null
  }
}
const cases = vectors.decideImportMerge as unknown as Vector[]

const pool = testPool()
const USER = 'merge-user'
const SHEET = sheetId(42)

const insert = (table: string, row: Record<string, unknown>) => {
  const columns = Object.keys(row)
  return pool.query(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    Object.values(row),
  )
}

const instant = (value: string | Date | null) => (value === null ? null : new Date(value).getTime())

describe('cloud save merge module (shared vectors, applied to the database)', () => {
  beforeAll(async () => {
    await setupTestServer()
  })
  afterAll(async () => {
    await teardownTestServer()
    await pool.end()
  })
  beforeEach(async () => {
    await cleanDatabase()
    await insert('"user"', { id: USER, name: USER, email: `${USER}@example.invalid` })
  })

  it('writes exactly what every decideImportMerge vector decides', async () => {
    expect(cases.length).toBeGreaterThan(100)
    for (const [index, vector] of cases.entries()) {
      const suffix = `_c${index}`
      const mapId = (id: string | null) => (id === null ? null : `${id}${suffix}`)
      const unmapId = (id: string | null) => (id === null ? null : id.replace(suffix, ''))
      const saveId = `dsav_v${index}`
      const existing = vector.existing
      await insert('score_saves', {
        id: saveId,
        user_id: USER,
        name: 'vector',
        region: 'jp',
        revision: existing ? existing.revision : 0,
        record_count: existing && existing.deletedAt === null ? 1 : 0,
      })
      if (existing) {
        const provenance = existing.provenance
        if (provenance.importJobId !== null) {
          await insert('score_import_jobs', {
            id: mapId(provenance.importJobId),
            user_id: USER,
            save_id: saveId,
            source: provenance.source,
            fetched_by: provenance.fetchedBy,
            trigger: 'auto',
            idempotency_key: `prev${suffix}`,
            status: 'succeeded',
            raw_payload_sha256: provenance.rawPayloadSha256,
            fetched_at: provenance.fetchedAt,
          })
        }
        await insert('score_records', {
          save_id: saveId,
          sheet_id: SHEET,
          user_id: USER,
          achievement: existing.achievement,
          combo_flag: existing.comboFlag,
          sync_flag: existing.syncFlag,
          dx_score: existing.dxScore,
          best50_bucket: existing.best50Bucket,
          provider_record_id: existing.providerRecordId,
          source: provenance.source,
          claimed_source: provenance.claimedSource,
          fetched_by: provenance.fetchedBy,
          verification: provenance.verification,
          entry_method: provenance.entryMethod,
          source_account_id: provenance.sourceAccountId,
          import_job_id: mapId(provenance.importJobId),
          raw_payload_sha256: provenance.rawPayloadSha256,
          fetched_at: provenance.fetchedAt,
          edited_from_job_id: provenance.editedFromJobId,
          revision: existing.revision,
          value_changed_at: '2026-01-01T00:00:00.000Z',
          deleted_at: existing.deletedAt,
        })
      }
      const job = vector.job
      await insert('score_import_jobs', {
        id: mapId(job.id),
        user_id: USER,
        save_id: saveId,
        source: job.source,
        fetched_by: job.fetchedBy,
        trigger: job.trigger,
        idempotency_key: `job${suffix}`,
        status: 'running',
        started_at: job.startedAt,
        fetched_at: job.fetchedAt,
        raw_payload_sha256: job.rawPayloadSha256,
        source_account_id: job.sourceAccountId,
      })

      const incoming = vector.incoming as unknown as MergeRecord
      const result = await runDatabase((database) =>
        database.transaction(() =>
          Effect.gen(function* () {
            const save = yield* lockSave(database, USER, saveId)
            return yield* applyImportRecords(
              database,
              save,
              { ...(job as never as Parameters<typeof applyImportRecords>[2]), id: mapId(job.id)! },
              [{ ...incoming, sheetId: SHEET }],
            )
          }),
        ),
      )

      const expected = vector.expected
      const context = `vector ${index}: ${vector.name}`
      expect(result.counts[expected.countKey as keyof typeof result.counts], context).toBe(1)
      expect(result.counts.fetched, context).toBe(1)

      const { rows } = await pool.query('SELECT * FROM score_records WHERE save_id = $1', [saveId])
      const { rows: saves } = await pool.query('SELECT revision, record_count FROM score_saves WHERE id = $1', [saveId])
      const { rows: events } = await pool.query(
        'SELECT kind, import_job_id FROM score_record_events WHERE save_id = $1',
        [saveId],
      )
      const startRevision = existing ? existing.revision : 0
      expect(Number(saves[0].revision), context).toBe(startRevision + (expected.bumpRevision ? 1 : 0))
      expect(saves[0].record_count, context).toBe(
        (existing && existing.deletedAt === null ? 1 : 0) + expected.liveDelta,
      )
      expect(
        events.map((event) => event.kind),
        context,
      ).toEqual(expected.eventKind ? [expected.eventKind] : [])

      const state = expected.next ?? (existing ? { ...existing, deleted: existing.deletedAt !== null } : null)
      expect(rows.length, context).toBe(state ? 1 : 0)
      if (!state) continue
      const row = rows[0]
      const actual = {
        achievement: row.achievement,
        comboFlag: row.combo_flag,
        syncFlag: row.sync_flag,
        dxScore: row.dx_score,
        best50Bucket: row.best50_bucket,
        providerRecordId: row.provider_record_id,
        deleted: row.deleted_at !== null,
        provenance: {
          source: row.source,
          claimedSource: row.claimed_source,
          fetchedBy: row.fetched_by,
          verification: row.verification,
          entryMethod: row.entry_method,
          sourceAccountId: row.source_account_id,
          importJobId: unmapId(row.import_job_id),
          rawPayloadSha256: row.raw_payload_sha256,
          fetchedAt: instant(row.fetched_at),
          editedFromJobId: row.edited_from_job_id,
        },
      }
      const provenance = state.provenance
      expect(actual, context).toEqual({
        achievement: state.achievement,
        comboFlag: state.comboFlag,
        syncFlag: state.syncFlag,
        dxScore: state.dxScore,
        best50Bucket: state.best50Bucket,
        providerRecordId: state.providerRecordId,
        deleted: state.deleted,
        provenance: { ...provenance, fetchedAt: instant(provenance.fetchedAt) },
      })
      expect(Number(row.revision), context).toBe(expected.bumpRevision ? startRevision + 1 : startRevision)
      const valueMoved = instant(row.value_changed_at) !== instant('2026-01-01T00:00:00.000Z')
      // A record the import creates gets its value as it is written
      expect(valueMoved, context).toBe(existing ? expected.valueChanged : true)
    }
  })

  it('pages a 2500-record import at 1000 per page: every record exactly once', async () => {
    await insert('score_saves', { id: 'dsav_cursor', user_id: USER, name: 'cursor', region: 'jp' })
    const records = Array.from({ length: 2500 }, (_, i) => ({
      sheetId: sheetId(i),
      achievement: 900000 + i,
      comboFlag: null,
      syncFlag: null,
    }))
    const { job, revision } = await importRecords(USER, 'dsav_cursor', 'dxrating-json', records)
    expect(revision).toBe(2500)
    expect(job.counts).toMatchObject({ fetched: 2500, inserted: 2500 })

    const seen: string[] = []
    const revisions: number[] = []
    // Only the last page carries the checksum of the whole save
    const checksums: unknown[] = []
    let since = 0
    for (;;) {
      const page = await runDatabase((database) => pullChanges(database, USER, 'dsav_cursor', since, 1000))
      expect(page.resetRequired).toBe(false)
      seen.push(...page.records.map((record) => record.sheetId))
      revisions.push(...page.records.map((record) => record.revision))
      checksums.push(page.checksum)
      since = page.nextSince
      if (!page.hasMore) break
    }
    expect(checksums).toEqual([
      null,
      null,
      { count: 2500, sumAchievement: records.reduce((sum, record) => sum + record.achievement, 0) },
    ])
    expect(seen).toHaveLength(2500)
    expect(new Set(seen).size).toBe(2500)
    expect(revisions).toEqual(Array.from({ length: 2500 }, (_, i) => i + 1))
    const { rows } = await pool.query(
      `SELECT count(*)::integer AS n, count(DISTINCT revision)::integer AS revisions FROM score_records
       WHERE save_id = 'dsav_cursor'`,
    )
    expect(rows[0]).toEqual({ n: 2500, revisions: 2500 })
  })

  it('keys the short-circuit on the records it merges, never on the payload hash (meta#102)', async () => {
    await insert('score_saves', { id: 'dsav_key', user_id: USER, name: 'key', region: 'jp' })
    const auto = (records: MergeRecord[], sha: string) =>
      importRecords(USER, 'dsav_key', 'lxns', records, { trigger: 'auto', sourceAccountId: 'friend-1', sha })
    const accepted = [{ sheetId: sheetId(1), achievement: 1000000, comboFlag: null, syncFlag: null }]
    const first = await auto(accepted, 'd'.repeat(64))
    expect(first.path).toEqual({ kind: 'merge', reason: 'no-previous-job' })

    // the same upstream payload, but a fixed catalog now lets one more of its scores through: the records differ, so
    // the job merges and the score lands
    const more = [...accepted, { sheetId: sheetId(2), achievement: 1005000, comboFlag: null, syncFlag: null }]
    const fixed = await auto(more, 'd'.repeat(64))
    expect(fixed.path).toEqual({ kind: 'merge', reason: 'records-changed' })
    expect(fixed.job.counts).toMatchObject({ inserted: 1, unchanged: 1 })

    // the same records under another payload hash (an unrelated field of the payload changed): nothing to merge
    const same = await auto(more, 'e'.repeat(64))
    expect(same.path).toEqual({ kind: 'skip', reason: 'unchanged', previousJobId: fixed.job.id })
    expect(same.revision).toBe(fixed.revision)
  })

  it('short-circuits an automatic job whose records match the last success', async () => {
    await insert('score_saves', { id: 'dsav_hash', user_id: USER, name: 'hash', region: 'jp' })
    const records = [1, 2, 3].map((n) => ({
      sheetId: sheetId(n),
      achievement: 1000000,
      comboFlag: null,
      syncFlag: null,
    }))
    const first = await importRecords(USER, 'dsav_hash', 'lxns', records, {
      trigger: 'auto',
      sourceAccountId: 'friend-1',
      sha: 'b'.repeat(64),
    })
    expect(first.job.counts).toMatchObject({ inserted: 3 })
    const eventsBefore = await pool.query(`SELECT count(*)::integer AS n FROM score_record_events`)

    const second = await importRecords(USER, 'dsav_hash', 'lxns', records, {
      trigger: 'auto',
      sourceAccountId: 'friend-1',
      sha: 'b'.repeat(64),
    })
    expect(second.path).toEqual({ kind: 'skip', reason: 'unchanged', previousJobId: first.job.id })
    expect(second.job.status).toBe('succeeded')
    expect(second.job.counts).toMatchObject({ fetched: 3, unchanged: 3, inserted: 0, improved: 0 })
    expect(second.revision).toBe(first.revision)
    expect((await pool.query(`SELECT count(*)::integer AS n FROM score_record_events`)).rows).toEqual(eventsBefore.rows)
    // a merge would have pointed the verified records at the second job (the same-origin refresh); nothing was written
    const jobRefs = await pool.query(`SELECT DISTINCT import_job_id FROM score_records WHERE save_id = 'dsav_hash'`)
    expect(jobRefs.rows).toEqual([{ import_job_id: first.job.id }])

    const changed = records.map((record) => ({ ...record, achievement: 1005000 }))

    // another account, or a user-started import, merges as usual
    const otherAccount = await importRecords(USER, 'dsav_hash', 'lxns', changed, {
      trigger: 'auto',
      sourceAccountId: 'friend-2',
      sha: 'b'.repeat(64),
    })
    expect(otherAccount.path).toEqual({ kind: 'merge', reason: 'no-previous-job' })
    expect(otherAccount.job.counts).toMatchObject({ improved: 3 })

    // the user deletes a record; the same payload again: the save changed since the last job, so an automatic job
    // merges, and the deletion stays (§5.3 rule 2); a user-started one merges and revives it
    const deleted = await runDatabase((database) =>
      applyMutations(database, USER, 'dsav_hash', [deleteMutation(sheetId(2), otherAccount.revision)]),
    )
    expect(deleted.result.results[0]!.status).toBe('applied')
    const auto = await importRecords(USER, 'dsav_hash', 'lxns', changed, {
      trigger: 'auto',
      sourceAccountId: 'friend-2',
      sha: 'b'.repeat(64),
    })
    expect(auto.path).toEqual({ kind: 'merge', reason: 'save-changed' })
    expect(auto.job.counts).toMatchObject({ fetched: 3, unchanged: 2, inserted: 0, skippedDeleted: 1 })
    expect(auto.revision).toBe(deleted.result.revision)
    const tombstone = await pool.query(
      `SELECT deleted_at IS NOT NULL AS deleted FROM score_records WHERE save_id = 'dsav_hash' AND sheet_id = $1`,
      [sheetId(2)],
    )
    expect(tombstone.rows).toEqual([{ deleted: true }])

    const user = await importRecords(USER, 'dsav_hash', 'lxns', changed, {
      trigger: 'user',
      sourceAccountId: 'friend-2',
      sha: 'b'.repeat(64),
    })
    expect(user.path).toEqual({ kind: 'merge', reason: 'user-trigger' })
    expect(user.job.counts).toMatchObject({ fetched: 3, inserted: 1, unchanged: 2 })
    expect(user.revision).toBe(deleted.result.revision + 1)
    const revived = await pool.query(
      `SELECT revision, deleted_at FROM score_records WHERE save_id = 'dsav_hash' AND sheet_id = $1`,
      [sheetId(2)],
    )
    expect(revived.rows).toEqual([{ revision: String(user.revision), deleted_at: null }])
    const lastEvent = await pool.query(
      `SELECT kind, import_job_id FROM score_record_events WHERE save_id = 'dsav_hash' AND sheet_id = $1
       ORDER BY id DESC LIMIT 1`,
      [sheetId(2)],
    )
    expect(lastEvent.rows).toEqual([{ kind: 'import_applied', import_job_id: user.job.id }])
    const saves = await pool.query(`SELECT record_count FROM score_saves WHERE id = 'dsav_hash'`)
    expect(saves.rows).toEqual([{ record_count: 3 }])
  })

  it('does not short-circuit an automatic job past a deletion an earlier identical job only skipped by its start time', async () => {
    await insert('score_saves', { id: 'dsav_during', user_id: USER, name: 'during', region: 'jp' })
    const first = await importRecords(
      USER,
      'dsav_during',
      'lxns',
      [{ sheetId: sheetId(1), achievement: 1000000, comboFlag: null, syncFlag: null }],
      { trigger: 'auto', sourceAccountId: 'friend-1', sha: '1'.repeat(64) },
    )
    const better = [{ sheetId: sheetId(1), achievement: 1005000, comboFlag: null, syncFlag: null }]
    // an automatic job starts, the user deletes the record while it runs, the job completes with a better score:
    // the deletion is newer than the job, so it stays
    const { job } = await runDatabase((database) =>
      startImportJob(database, {
        userId: USER,
        saveId: 'dsav_during',
        source: 'lxns',
        trigger: 'auto',
        idempotencyKey: 'during-running',
        sourceAccountId: 'friend-1',
        sourceAccountKind: 'lxns_friend_code',
        fetchedAt: new Date(),
        rawPayloadSha256: '2'.repeat(64),
      }),
    )
    const deleted = await runDatabase((database) =>
      applyMutations(database, USER, 'dsav_during', [deleteMutation(sheetId(1), first.revision)]),
    )
    expect(deleted.result.results[0]!.status).toBe('applied')
    const during = await runDatabase((database) =>
      completeImportJob(database, { userId: USER, saveId: 'dsav_during', jobId: job.id, records: better }),
    )
    expect(during.job.counts).toMatchObject({ skippedDeleted: 1 })

    // the same payload again: this job started after the deletion, so the merge restores the strictly better score
    // instead of reusing the earlier job's decision
    const next = await importRecords(USER, 'dsav_during', 'lxns', better, {
      trigger: 'auto',
      sourceAccountId: 'friend-1',
      sha: '2'.repeat(64),
    })
    expect(next.path).toEqual({ kind: 'merge', reason: 'save-changed' })
    expect(next.job.counts).toMatchObject({ inserted: 1, skippedDeleted: 0 })
    const record = await pool.query(
      `SELECT achievement, deleted_at FROM score_records WHERE save_id = 'dsav_during' AND sheet_id = $1`,
      [sheetId(1)],
    )
    expect(record.rows).toEqual([{ achievement: 1005000, deleted_at: null }])
  })

  it('dates the writes of a transaction when it holds the save lock, not when it began', async () => {
    await insert('score_saves', { id: 'dsav_clock', user_id: USER, name: 'clock', region: 'jp' })
    // A transaction that waited (here: slept) before it got the lock: an import job may have started meanwhile
    const { began, locked } = await runDatabase((database) =>
      saveTransaction(database, () =>
        Effect.gen(function* () {
          const { rows } = yield* database.raw<{ began: Date }>('test.began', 'SELECT now() AS began, pg_sleep(0.05)')
          const save = yield* lockSave(database, USER, 'dsav_clock')
          return { began: rows[0]!.began, locked: save.now }
        }),
      ),
    )
    expect(locked.getTime() - began.getTime()).toBeGreaterThanOrEqual(40)
  })

  it('does not short-circuit an automatic job past a replace, which keeps duplicates its own way', async () => {
    await insert('score_saves', { id: 'dsav_replace', user_id: USER, name: 'replace', region: 'jp' })
    // two results of one chart with the same score: the replace keeps the first, the merge backfills the DX score
    const records = [
      { sheetId: sheetId(1), achievement: 1000000, comboFlag: null, syncFlag: null, dxScore: null },
      { sheetId: sheetId(1), achievement: 1000000, comboFlag: null, syncFlag: null, dxScore: 100 },
    ]
    const replaced = await runDatabase((database) =>
      replaceRecords(
        database,
        USER,
        'dsav_replace',
        {
          ifRevision: 0,
          idempotencyKey: 'replace-duplicates',
          source: 'dxrating-json',
          records,
        },
        null,
      ),
    )
    expect(replaced.job.status).toBe('succeeded')
    const next = await importRecords(USER, 'dsav_replace', 'dxrating-json', records, {
      trigger: 'auto',
      sha: canonicalSha256(records),
    })
    // the replace left no revision to reuse, so the merge runs (and backfills the DX score)
    expect(next.path).toEqual({ kind: 'merge', reason: 'save-changed' })
    const record = await pool.query(
      `SELECT dx_score FROM score_records WHERE save_id = 'dsav_replace' AND sheet_id = $1`,
      [sheetId(1)],
    )
    expect(record.rows).toEqual([{ dx_score: 100 }])
  })

  it('does not short-circuit an automatic job past a tombstone the cleanup purged since', async () => {
    await insert('score_saves', { id: 'dsav_purge', user_id: USER, name: 'purge', region: 'jp' })
    const records = [1, 2].map((n) => ({ sheetId: sheetId(n), achievement: 1000000, comboFlag: null, syncFlag: null }))
    const auto = () =>
      importRecords(USER, 'dsav_purge', 'lxns', records, {
        trigger: 'auto',
        sourceAccountId: 'friend-1',
        sha: 'c'.repeat(64),
      })
    const first = await auto()
    expect(first.job.counts).toMatchObject({ inserted: 2 })
    const deleted = await runDatabase((database) =>
      applyMutations(database, USER, 'dsav_purge', [deleteMutation(sheetId(2), first.revision)]),
    )
    expect(deleted.result.results[0]!.status).toBe('applied')
    // the identical payload skips the deletion, then takes the shortcut at that revision
    expect((await auto()).job.counts).toMatchObject({ unchanged: 1, skippedDeleted: 1 })
    const shortcut = await auto()
    expect(shortcut.path).toMatchObject({ kind: 'skip' })
    expect(shortcut.job.counts).toMatchObject({ fetched: 2, unchanged: 2 })

    // the tombstone ages past 90 days and the cleanup purges it: the save's revision does not move
    await pool.query(
      `UPDATE score_records SET deleted_at = now() - interval '100 days' WHERE save_id = 'dsav_purge' AND sheet_id = $1`,
      [sheetId(2)],
    )
    const report = await runDatabase((database) => runCloudSaveCleanup(database, new Date()))
    expect(report.tombstonesPurged).toBe(1)

    // the same payload merges again, and with no tombstone left the record comes back
    const after = await auto()
    expect(after.path).toEqual({ kind: 'merge', reason: 'save-changed' })
    expect(after.job.counts).toMatchObject({ fetched: 2, unchanged: 1, inserted: 1 })
    expect(after.revision).toBe(deleted.result.revision + 1)
  })

  it('allows one running job per save and source (409 helper) and replays idempotency keys', async () => {
    await insert('score_saves', { id: 'dsav_jobs', user_id: USER, name: 'jobs', region: 'jp' })
    const start = (key: string, source: 'lxns' | 'diving-fish' = 'lxns') =>
      runDatabase((database) =>
        startImportJob(database, {
          userId: USER,
          saveId: 'dsav_jobs',
          source,
          trigger: 'user',
          idempotencyKey: key,
        }).pipe(Effect.result),
      )
    const first = await start('key-00000001')
    expect(Result.isSuccess(first)).toBe(true)
    const firstJob = Result.isSuccess(first) ? first.success.job : null
    const conflict = await start('key-00000002')
    expect(Result.isFailure(conflict)).toBe(true)
    const failure = Result.isFailure(conflict) ? conflict.failure : null
    expect(failure).toBeInstanceOf(ImportInProgress)
    expect(failure instanceof ImportInProgress ? failure.jobId : null).toBe(firstJob!.id)
    const replay = await start('key-00000001')
    expect(Result.isSuccess(replay) && replay.success.replayed).toBe(true)
    expect(Result.isSuccess(replay) && replay.success.job.id).toBe(firstJob!.id)
    const otherSource = await start('key-00000003', 'diving-fish')
    expect(Result.isSuccess(otherSource)).toBe(true)
  })

  it('keeps deletions sticky against automatic imports of old data', async () => {
    await insert('score_saves', { id: 'dsav_sticky', user_id: USER, name: 'sticky', region: 'jp' })
    const value = (n: number, achievement: number) => ({
      sheetId: sheetId(n),
      achievement,
      comboFlag: null,
      syncFlag: null,
    })
    const state = async () => {
      const { rows: saves } = await pool.query(
        `SELECT revision, record_count FROM score_saves WHERE id = 'dsav_sticky'`,
      )
      const { rows } = await pool.query(
        `SELECT sheet_id, revision, deleted_at IS NOT NULL AS deleted FROM score_records WHERE save_id = 'dsav_sticky'
         ORDER BY sheet_id`,
      )
      return {
        revision: Number(saves[0].revision),
        recordCount: saves[0].record_count as number,
        records: rows.map((row) => ({ sheetId: row.sheet_id, revision: Number(row.revision), deleted: row.deleted })),
      }
    }
    const imported = await importRecords(
      USER,
      'dsav_sticky',
      'lxns',
      [value(1, 1000000), value(2, 1000000), value(3, 1000000)],
      { trigger: 'auto' },
    )
    // the user deletes all three through the mutation path (tombstones keep the deleted value)
    const deleted = await runDatabase((database) =>
      applyMutations(
        database,
        USER,
        'dsav_sticky',
        [1, 2, 3].map((n) => deleteMutation(sheetId(n), imported.revision)),
      ),
    )
    expect(deleted.result.results.map((result) => result.status)).toEqual(['applied', 'applied', 'applied'])
    expect(await state()).toEqual({
      revision: 6,
      recordCount: 0,
      records: [1, 2, 3].map((n) => ({ sheetId: sheetId(n), revision: 3 + n, deleted: true })),
    })

    const auto = await importRecords(USER, 'dsav_sticky', 'lxns', [value(1, 1000000), value(2, 990000)], {
      trigger: 'auto',
      sha: 'c'.repeat(64),
    })
    expect(auto.job.counts).toMatchObject({ skippedDeleted: 2, inserted: 0 })
    expect(auto.revision).toBe(6)
    const better = await importRecords(USER, 'dsav_sticky', 'lxns', [value(2, 1001000)], {
      trigger: 'auto',
      sha: 'd'.repeat(64),
    })
    expect(better.job.counts).toMatchObject({ inserted: 1 })
    const user = await importRecords(USER, 'dsav_sticky', 'lxns', [value(1, 1000000)], {
      trigger: 'user',
      sha: 'e'.repeat(64),
    })
    expect(user.job.counts).toMatchObject({ inserted: 1 })
    // each revival takes a new revision and counts as live again
    expect(await state()).toEqual({
      revision: 8,
      recordCount: 2,
      records: [
        { sheetId: sheetId(1), revision: 8, deleted: false },
        { sheetId: sheetId(2), revision: 7, deleted: false },
        { sheetId: sheetId(3), revision: 6, deleted: true },
      ],
    })

    // a deletion while the job ran wins even over a user import: the job starts, then the user deletes
    const { job } = await runDatabase((database) =>
      startImportJob(database, {
        userId: USER,
        saveId: 'dsav_sticky',
        source: 'lxns',
        trigger: 'user',
        idempotencyKey: 'sticky-running',
        fetchedAt: new Date(),
        rawPayloadSha256: 'f'.repeat(64),
      }),
    )
    const during = await runDatabase((database) =>
      applyMutations(database, USER, 'dsav_sticky', [deleteMutation(sheetId(1), 8)]),
    )
    expect(during.result.results[0]!.status).toBe('applied')
    const completed = await runDatabase((database) =>
      completeImportJob(database, { userId: USER, saveId: 'dsav_sticky', jobId: job.id, records: [value(1, 1010000)] }),
    )
    expect(completed.job.counts).toMatchObject({ skippedDeleted: 1 })
    expect(await state()).toEqual({
      revision: 9,
      recordCount: 1,
      records: [
        { sheetId: sheetId(1), revision: 9, deleted: true },
        { sheetId: sheetId(2), revision: 7, deleted: false },
        { sheetId: sheetId(3), revision: 6, deleted: true },
      ],
    })
  })
})