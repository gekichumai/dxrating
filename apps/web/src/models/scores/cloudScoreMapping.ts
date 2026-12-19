import type { SetValue } from '@gekichumai/api-contract'
import { isKnownServerValue, type RecordDTO, type UnknownServerValue } from '@/lib/serverTypes'
import {
  ENTRY_METHODS,
  FETCHED_BY,
  fromAchievementInt,
  SCORE_SOURCES,
  toAchievementInt,
  VERIFICATIONS,
  type Best50Bucket,
  type ComboFlag,
  type ExistingScoreRecord,
  type ImportProvider,
  type Provenance,
  type ScoreSource,
  type SheetIdentity,
  type SyncFlag,
} from '@gekichumai/maimai-domain'
import type { PlayEntry } from '../../components/rating/RatingCalculatorAddEntryForm'
import type { ManualEntry, ScoreRecord } from './ScoreRepository'

/**
 * Mapping between the cloud save wire format (`RecordDTO`, design §5.1) and the web's score shapes (`ScoreRecord`
 * for readers, `PlayEntry` for the rating calculator).
 */

/** A record of a cloud save as this device sees it: the server's, or the server's with pending changes on top */
export interface CloudRecord extends ExistingScoreRecord {
  sheetId: string
  /** A pending outbox change produced this value; the server has not confirmed it yet */
  pending: boolean
}

const COMBO_FLAGS: Record<NonNullable<ComboFlag>, true> = { fc: true, fcp: true, ap: true, app: true }
const SYNC_FLAGS: Record<NonNullable<SyncFlag>, true> = { fs: true, fsp: true, fsd: true, fsdp: true, sync: true }
const BEST50_BUCKETS: Record<Best50Bucket, true> = { b15: true, b35: true }

/** A value this build knows, or null: a flag or hint a newer backend added reads as none */
function knownOrNull<K extends string>(
  known: Readonly<Record<K, true>>,
  value: K | UnknownServerValue | null,
): K | null {
  return value !== null && isKnownServerValue(known, value) ? value : null
}

/**
 * A record's provenance as this build can tell it. A value a newer backend added (a new source, a new kind of
 * verification) never makes the record read as more than this build can check: it reads as not verified, and an
 * unknown source reads as a claim of that source.
 */
function provenanceFromDTO(provenance: RecordDTO['provenance']): Provenance {
  const { source, fetchedBy, verification, entryMethod } = provenance
  if (
    isKnownServerValue(SCORE_SOURCES, source) &&
    isKnownServerValue(FETCHED_BY, fetchedBy) &&
    isKnownServerValue(VERIFICATIONS, verification) &&
    isKnownServerValue(ENTRY_METHODS, entryMethod)
  ) {
    return { ...provenance, source, fetchedBy, verification, entryMethod }
  }
  const knownSource = isKnownServerValue(SCORE_SOURCES, source)
  return {
    ...provenance,
    source: knownSource ? source : 'dxrating-json',
    claimedSource: knownSource ? provenance.claimedSource : String(source),
    // A file claim of an unknown source is the client's, whoever fetched the real one
    fetchedBy: knownSource && isKnownServerValue(FETCHED_BY, fetchedBy) ? fetchedBy : 'client',
    verification:
      isKnownServerValue(VERIFICATIONS, verification) && verification !== 'verified' ? verification : 'client_reported',
    entryMethod: isKnownServerValue(ENTRY_METHODS, entryMethod) ? entryMethod : 'import',
  }
}

export function recordFromDTO(dto: RecordDTO): CloudRecord {
  return {
    sheetId: dto.sheetId,
    achievement: dto.achievement,
    comboFlag: knownOrNull(COMBO_FLAGS, dto.comboFlag),
    syncFlag: knownOrNull(SYNC_FLAGS, dto.syncFlag),
    dxScore: dto.dxScore,
    best50Bucket: knownOrNull(BEST50_BUCKETS, dto.best50Bucket),
    providerRecordId: dto.providerRecordId,
    provenance: provenanceFromDTO(dto.provenance),
    revision: dto.revision,
    deletedAt: dto.deletedAt,
    pending: false,
  }
}

const PROVIDER_BY_SOURCE: Partial<Record<ScoreSource, ImportProvider>> = {
  'maimai-net-jp': 'maimai-net',
  'maimai-net-intl': 'maimai-net',
  lxns: 'lxns',
  'diving-fish': 'diving-fish',
  'maishift-jp': 'maishift',
  'maishift-intl': 'maishift',
  kamaitachi: 'kamaitachi',
  'aqua-dx': 'aqua-dx',
  'mu-net': 'mu-net',
  'aqua-sqlite': 'aqua-sqlite',
}

/** The import provider of a record's source, as `PlayEntry.source` names it; none for manual and file records */
export function providerOfSource(source: ScoreSource): ImportProvider | undefined {
  return PROVIDER_BY_SOURCE[source]
}

export function cloudRecordToScoreRecord(record: CloudRecord, identity: SheetIdentity): ScoreRecord {
  return {
    sheetId: record.sheetId,
    identity,
    achievement: record.achievement,
    achievementRate: fromAchievementInt(record.achievement),
    comboFlag: record.comboFlag,
    syncFlag: record.syncFlag,
    dxScore: record.dxScore,
    // `calculateBest50` honours Diving-Fish hints only, as the local save does (`playEntryToScoreRecord`). A record a
    // client uploaded (a backup, a rating file) carries a hint only where the device's calculator honoured one, so it
    // keeps reading the same; the hint never changes the record's verification
    best50Bucket: honoursBucketHint(record) ? record.best50Bucket : null,
    provenance: record.provenance,
  }
}

/**
 * Whether the calculator reads a record's best 50 hint. A server import stores one only from Diving-Fish: a
 * Diving-Fish record's own, or the bucket a Diving-Fish job wrote onto a better score it kept from another provider
 * (`decideImportMerge`), which keeps that provider's provenance. A record a client uploaded (a backup, a rating file)
 * carries a hint only where the device's calculator honoured one (`entriesToImportRecords`). A manual entry carries
 * none
 */
function honoursBucketHint(record: CloudRecord): boolean {
  return record.provenance.source !== 'manual'
}

/** The calculator's entry of a record, in the format the local save and JSON exports use */
export function cloudRecordToPlayEntry(record: CloudRecord, identity: SheetIdentity | null | undefined): PlayEntry {
  const entry: PlayEntry = {
    sheetId: record.sheetId,
    achievementRate: fromAchievementInt(record.achievement),
    comboFlag: record.comboFlag,
    syncFlag: record.syncFlag,
  }
  if (identity) entry.identity = identity
  if (record.dxScore !== null) entry.dxScore = record.dxScore
  const provider = providerOfSource(record.provenance.source)
  if (provider) {
    entry.source = { provider }
    if (record.providerRecordId !== null) entry.source.providerId = record.providerRecordId
    if (provider === 'diving-fish' && record.best50Bucket !== null) entry.source.best50Bucket = record.best50Bucket
  }
  // A backed-up (`legacy-local`) record keeps the hint its device honoured without claiming a provider, so
  // `best50HintOf` finds it here only
  if (record.best50Bucket !== null && honoursBucketHint(record)) {
    entry.providerConfig = { divingFish: { ratingEligibility: record.best50Bucket } }
  }
  return entry
}

/** The `set` value of a manual entry; throws when its achievement is not a valid percentage */
export function manualEntryToSetValue(entry: ManualEntry): SetValue {
  const achievement = typeof entry.achievementRate === 'number' ? toAchievementInt(entry.achievementRate) : null
  if (achievement === null) {
    throw new RangeError(`Achievement out of range: ${String(entry.achievementRate)}`)
  }
  return {
    achievement,
    comboFlag: entry.comboFlag ?? null,
    syncFlag: entry.syncFlag ?? null,
    dxScore: typeof entry.dxScore === 'number' ? entry.dxScore : null,
  }
}

/** Live records only: the server's checksum (§5.8) */
export function checksumOf(records: Iterable<Pick<CloudRecord, 'achievement' | 'deletedAt'>>) {
  let count = 0
  let sumAchievement = 0
  for (const record of records) {
    if (record.deletedAt !== null) continue
    count++
    sumAchievement += record.achievement
  }
  return { count, sumAchievement }
}