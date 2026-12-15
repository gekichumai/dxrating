import { best50HintOf, toAchievementInt, type ManualEntryMethod, type SheetIdentity } from '@gekichumai/maimai-domain'
import { RATING_ENTRIES_STORAGE_KEY } from '../../catalog/savedDataMigration'
import type { PlayEntry } from '../../components/rating/RatingCalculatorAddEntryForm'
import {
  type ImportMeta,
  type ImportProgress,
  type ImportResult,
  type ManualEntry,
  type ScoreRecord,
  type ScoreRepositoryStatus,
  type ServerImportArgs,
  type ServerImportKind,
  UnsupportedScoreOperationError,
  type WebScoreRepository,
} from './ScoreRepository'
import { collapseScoreRecordList, type InternalLevelResolver } from './collapseScoreRecords'

/** The identity of a sheet in the catalog, or nothing while the catalog is loading or the sheet is unknown */
export type SheetIdentityResolver = (sheetId: string) => SheetIdentity | null | undefined

const LOCAL_STATUS: ScoreRepositoryStatus = Object.freeze({
  state: 'idle',
  pendingCount: 0,
  lastSyncedRevision: 0,
  issues: Object.freeze([]),
})

const EMPTY_ENTRIES: readonly PlayEntry[] = Object.freeze([])

/** An empty key is a valid empty save. An unreadable key cannot be compared before a quick edit. */
function readSnapshot(storage: Storage | null): string | null | undefined {
  try {
    return storage?.getItem(RATING_ENTRIES_STORAGE_KEY)
  } catch {
    return undefined
  }
}

function decodeSnapshot(stored: string | null | undefined): readonly PlayEntry[] | null {
  if (stored === undefined) return null
  if (stored === null) return EMPTY_ENTRIES
  try {
    const parsed: unknown = JSON.parse(stored)
    return Array.isArray(parsed) ? (parsed as PlayEntry[]) : null
  } catch {
    return null
  }
}

/** Reads the saved entries; a missing, unreadable or malformed value reads as no entries */
export function readStoredEntries(storage: Storage | null): readonly PlayEntry[] {
  return decodeSnapshot(readSnapshot(storage)) ?? EMPTY_ENTRIES
}

/** The record of a saved entry, or `null` when it has no known identity or no valid achievement */
export function playEntryToScoreRecord(
  entry: PlayEntry,
  resolveIdentity: SheetIdentityResolver | null,
): ScoreRecord | null {
  if (!entry || typeof entry.sheetId !== 'string') return null
  const identity = entry.identity ?? resolveIdentity?.(entry.sheetId) ?? null
  if (!identity) return null
  const achievement = typeof entry.achievementRate === 'number' ? toAchievementInt(entry.achievementRate) : null
  if (achievement === null) return null

  return {
    sheetId: entry.sheetId,
    identity,
    achievement,
    achievementRate: entry.achievementRate,
    comboFlag: entry.comboFlag ?? null,
    syncFlag: entry.syncFlag ?? null,
    dxScore: typeof entry.dxScore === 'number' ? entry.dxScore : null,
    best50Bucket: best50HintOf(entry),
    provenance: null,
  }
}

/** The maimai NET merge: new charts are added, a higher achievement replaces the saved values of its chart */
export function mergeImportedEntries(current: readonly PlayEntry[], imported: readonly PlayEntry[]): PlayEntry[] {
  const merged = [...current]
  for (const entry of imported) {
    const index = merged.findIndex((item) => item.sheetId === entry.sheetId)
    if (index < 0) {
      merged.push(entry)
      continue
    }
    const existing = merged[index]!
    if (entry.achievementRate > existing.achievementRate) {
      // The score values move together; everything else of the saved entry (identity, source) stays
      const updated: PlayEntry = {
        ...existing,
        achievementRate: entry.achievementRate,
        comboFlag: entry.comboFlag,
        syncFlag: entry.syncFlag,
      }
      if (entry.dxScore === undefined) delete updated.dxScore
      else updated.dxScore = entry.dxScore
      merged[index] = updated
    }
  }
  return merged
}

/** The saved entries an import leaves: `merge` keeps the save and adds or raises charts, `replace` becomes the save */
export function nextEntriesForImport(
  current: readonly PlayEntry[],
  imported: readonly PlayEntry[],
  mode: ImportMeta['mode'],
): PlayEntry[] {
  return mode === 'merge' ? mergeImportedEntries(current, imported) : [...imported]
}

/**
 * The local save: the entries under `localStorage['rating-calculator-entries']`, in the format the web has always
 * written (existing saves load unchanged). Every write replaces the whole key, as before. Without a storage (SSR,
 * or a browser that refuses it) the save lives in memory only and starts empty.
 */
export class LocalScoreRepository implements WebScoreRepository {
  readonly kind = 'local' as const
  readonly status = LOCAL_STATUS
  /** The save is read synchronously when the repository is created */
  readonly ready = true

  private currentEntries: readonly PlayEntry[]
  private storedSnapshot: string | null | undefined
  private unsaved = false
  private records: readonly ScoreRecord[] | null = null
  private recordsBySheetId: Map<string, ScoreRecord> | null = null
  private resolveIdentity: SheetIdentityResolver | null = null
  private resolveInternalLevel: InternalLevelResolver | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly storage: Storage | null) {
    const snapshot = readSnapshot(storage)
    const entries = decodeSnapshot(snapshot)
    this.storedSnapshot = entries ? snapshot : undefined
    this.currentEntries = entries ?? EMPTY_ENTRIES
  }

  /** A save that lives in memory only, starting with `entries` (fixtures for dev and preview demos, tests) */
  static inMemory(entries: readonly PlayEntry[]): LocalScoreRepository {
    const repository = new LocalScoreRepository(null)
    repository.currentEntries = entries
    return repository
  }

  entries(): readonly PlayEntry[] {
    return this.currentEntries
  }

  /** Only quick edits opt in. A stale edit or undo must not replace a newer whole save from another tab. */
  checkQuickEdit(): boolean {
    if (!this.storage) return true
    const snapshot = readSnapshot(this.storage)
    if (snapshot === undefined) return false
    if (snapshot === this.storedSnapshot) return true
    // Never discard changes that have only made it to memory.
    if (this.unsaved) return false
    const entries = decodeSnapshot(snapshot)
    if (entries) {
      this.storedSnapshot = snapshot
      this.currentEntries = entries
      this.invalidateRecords()
      this.notify()
    }
    return false
  }

  get isTemporary(): boolean {
    return !this.storage || this.unsaved
  }

  /** One record per chart: duplicate entries of a chart are collapsed field by field (`collapseScoreRecords`) */
  list(): readonly ScoreRecord[] {
    if (!this.records) {
      const records: ScoreRecord[] = []
      for (const entry of this.currentEntries) {
        const record = playEntryToScoreRecord(entry, this.resolveIdentity)
        if (record) records.push(record)
      }
      const bySheetId = collapseScoreRecordList(records, this.resolveInternalLevel)
      this.records = Object.freeze([...bySheetId.values()])
      this.recordsBySheetId = bySheetId
    }
    return this.records
  }

  get(sheetId: string): ScoreRecord | undefined {
    this.list()
    return this.recordsBySheetId!.get(sheetId)
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }

  /** Fills in the identity of records whose saved entry has none (the catalog loads after the save) */
  setIdentityResolver(resolveIdentity: SheetIdentityResolver | null) {
    if (this.resolveIdentity === resolveIdentity) return
    this.resolveIdentity = resolveIdentity
    this.invalidateRecords()
    this.notify()
  }

  /** Ranks the best 50 hints of duplicate entries by rating (`collapseScoreRecords`); by achievement without it */
  setInternalLevelResolver(resolveInternalLevel: InternalLevelResolver | null) {
    if (this.resolveInternalLevel === resolveInternalLevel) return
    this.resolveInternalLevel = resolveInternalLevel
    this.invalidateRecords()
    this.notify()
  }

  setManual(entry: ManualEntry, _method: ManualEntryMethod): void {
    // The local save keeps no provenance, so the entry method is not recorded. The entry replaces the saved one of
    // its chart as a whole, as the calculator always did
    const index = this.currentEntries.findIndex((existing) => existing.sheetId === entry.sheetId)
    if (index >= 0) {
      const next = [...this.currentEntries]
      next[index] = entry
      this.write(next)
    } else {
      this.write([...this.currentEntries, entry])
    }
  }

  delete(sheetIds: string[]): void {
    const removed = new Set(sheetIds)
    this.write(this.currentEntries.filter((entry) => !removed.has(entry.sheetId)))
  }

  clear(): void {
    this.write([])
  }

  async applyImport(entries: PlayEntry[], meta: ImportMeta): Promise<ImportResult> {
    // Written before the promise settles, so the import is visible as soon as this returns
    // `planImport` previews exactly this result
    this.write(nextEntriesForImport(this.currentEntries, entries, meta.mode))
    return { count: entries.length }
  }

  runServerImport<K extends ServerImportKind>(kind: K, _args: ServerImportArgs[K]): AsyncIterable<ImportProgress> {
    throw new UnsupportedScoreOperationError(`Server import (${kind})`, this.kind)
  }

  /** @internal The saved data migrations (legacy sheet IDs); not a user action */
  applyMigration(entries: readonly PlayEntry[]) {
    this.write(entries)
  }

  /**
   * @internal The storage the save is kept in: the visitor's save keeps its import undo next to it (`importReview`).
   * `null` for a save in memory only (demos, tests).
   */
  get storageArea(): Storage | null {
    return this.storage
  }

  /**
   * @internal Puts back the entries saved before an import (`importUndo`); the local save keeps no provenance.
   * Unlike other writes, a restore that the storage refuses changes nothing and returns `false`, so the undo snapshot
   * is not given up for a restore that would be lost on reload.
   */
  restoreImportSnapshot(entries: readonly PlayEntry[]): boolean {
    if (this.storage) {
      try {
        this.persist(entries)
      } catch {
        return false
      }
    }
    this.currentEntries = entries
    this.invalidateRecords()
    this.notify()
    return true
  }

  /** @internal Wholesale replacement, for the `modifyEntries` compatibility adapter only */
  replaceEntries(entries: readonly PlayEntry[]) {
    this.write(entries)
  }

  private write(entries: readonly PlayEntry[]) {
    this.currentEntries = entries
    this.invalidateRecords()
    if (this.storage) {
      try {
        this.persist(entries)
      } catch {
        // A full or restricted storage keeps the change in memory for this visit, as before
        this.unsaved = true
      }
    }
    this.notify()
  }

  private persist(entries: readonly PlayEntry[]) {
    const snapshot = JSON.stringify(entries)
    this.storage!.setItem(RATING_ENTRIES_STORAGE_KEY, snapshot)
    this.storedSnapshot = snapshot
    this.unsaved = false
  }

  private invalidateRecords() {
    this.records = null
    this.recordsBySheetId = null
  }

  private notify() {
    for (const listener of [...this.listeners]) listener()
  }
}