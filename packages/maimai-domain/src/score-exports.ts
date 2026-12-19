import { DifficultyEnum, TypeEnum, type VersionEnum } from '@gekichumai/dxdata'
import { formatAchievementInt, fromAchievementInt, isAchievementInt, toAchievementInt } from './achievement.ts'
import { best50HintOf } from './rating-entries.ts'
import { isUtageType } from './sheet-identity.ts'
import { sheetLevelOn, type SongCatalog } from './song-catalog.ts'
import type {
  Best50Bucket,
  ComboFlag,
  PlaySource,
  Region,
  SheetDifficulty,
  StoredPlay,
  SyncFlag,
  VersionedSheet,
} from './types'

export const KAMAITACHI_BATCH_MANUAL_META = {
  game: 'maimaidx',
  playtype: 'Single',
  service: 'DXRating',
} as const

export type KamaitachiDifficulty =
  | 'Basic'
  | 'Advanced'
  | 'Expert'
  | 'Master'
  | 'Re:Master'
  | 'DX Basic'
  | 'DX Advanced'
  | 'DX Expert'
  | 'DX Master'
  | 'DX Re:Master'

export type KamaitachiLamp = 'FAILED' | 'CLEAR' | 'FULL COMBO' | 'FULL COMBO+' | 'ALL PERFECT' | 'ALL PERFECT+'

export type KamaitachiBatchManualScore =
  | {
      identifier: string
      matchType: 'inGameID'
      difficulty: KamaitachiDifficulty
      percent: number
      lamp: KamaitachiLamp
    }
  | {
      identifier: string
      matchType: 'songTitle'
      artist: string
      difficulty: KamaitachiDifficulty
      percent: number
      lamp: KamaitachiLamp
    }

export interface KamaitachiBatchManualDocument {
  meta: {
    game: 'maimaidx'
    playtype: 'Single'
    service: 'DXRating'
  }
  scores: KamaitachiBatchManualScore[]
}

export interface KamaitachiBatchManualExportResult {
  document: KamaitachiBatchManualDocument
  json: string
  exportedCount: number
  skippedUtageCount: number
  skippedUnmappedCount: number
}

export interface ScoresCsvExportOptions {
  bom?: boolean
  version?: VersionEnum
  region?: Region
}

export interface ScoresCsvExportResult {
  csv: string
  exportedCount: number
  skippedUnmappedCount: number
}

/**
 * Input entry accepted by both score exporters (`ScoreRecord`, `StoredPlay` / `PlayEntry`, or a plain record).
 */
export interface ScoreExportEntry {
  sheetId: string
  /** Integer achievement in 1/10000 % (`0..1010000`); takes precedence over `achievementRate` */
  achievement?: number
  /** Percentage achievement (`0..101`); converted via `toAchievementInt` when `achievement` is omitted */
  achievementRate?: number
  comboFlag?: ComboFlag | null
  syncFlag?: SyncFlag | null
  dxScore?: number | null
  best50Bucket?: Best50Bucket | null
  source?: string | PlaySource | null
  verification?: string | null
  provenance?: { source?: string | null; verification?: string | null } | null
  providerConfig?: StoredPlay['providerConfig']
}

export const SCORE_CSV_HEADER =
  'sheetId,songId,title,type,difficulty,internalLevel,achievementRate,dxScore,comboFlag,syncFlag,best50Bucket,source,verification'

const KAMAITACHI_DIFFICULTY_BY_TYPE: Record<
  typeof TypeEnum.STD | typeof TypeEnum.DX,
  Record<DifficultyEnum, KamaitachiDifficulty>
> = {
  [TypeEnum.STD]: {
    [DifficultyEnum.Basic]: 'Basic',
    [DifficultyEnum.Advanced]: 'Advanced',
    [DifficultyEnum.Expert]: 'Expert',
    [DifficultyEnum.Master]: 'Master',
    [DifficultyEnum.ReMaster]: 'Re:Master',
  },
  [TypeEnum.DX]: {
    [DifficultyEnum.Basic]: 'DX Basic',
    [DifficultyEnum.Advanced]: 'DX Advanced',
    [DifficultyEnum.Expert]: 'DX Expert',
    [DifficultyEnum.Master]: 'DX Master',
    [DifficultyEnum.ReMaster]: 'DX Re:Master',
  },
}

const CLEAR_ACHIEVEMENT_INT = 800000

function sortEntriesBySheetId(entries: readonly ScoreExportEntry[]): ScoreExportEntry[] {
  return [...entries].sort((a, b) => (a.sheetId < b.sheetId ? -1 : a.sheetId > b.sheetId ? 1 : 0))
}

function resolveAchievementInt(entry: ScoreExportEntry): number | null {
  if (entry.achievement !== undefined) {
    return isAchievementInt(entry.achievement) ? entry.achievement : null
  }
  if (typeof entry.achievementRate === 'number') {
    return toAchievementInt(entry.achievementRate)
  }
  return null
}

function resolveBest50Bucket(entry: ScoreExportEntry): Best50Bucket | null {
  if (entry.best50Bucket !== undefined && entry.best50Bucket !== null) {
    return entry.best50Bucket
  }
  return best50HintOf({
    source: typeof entry.source === 'object' && entry.source !== null ? entry.source : undefined,
    providerConfig: entry.providerConfig,
  })
}

function resolveSource(entry: ScoreExportEntry): string | null {
  if (entry.provenance?.source) return entry.provenance.source
  if (typeof entry.source === 'string' && entry.source.length > 0) return entry.source
  if (
    entry.source &&
    typeof entry.source === 'object' &&
    typeof entry.source.provider === 'string' &&
    entry.source.provider.length > 0
  ) {
    return entry.source.provider
  }
  return null
}

function resolveVerification(entry: ScoreExportEntry): string | null {
  const value = entry.provenance?.verification ?? entry.verification
  return typeof value === 'string' && value.length > 0 ? value : null
}

function toKamaitachiDifficulty(type: TypeEnum, difficulty: SheetDifficulty): KamaitachiDifficulty | null {
  if (type !== TypeEnum.STD && type !== TypeEnum.DX) return null
  return KAMAITACHI_DIFFICULTY_BY_TYPE[type][difficulty as DifficultyEnum] ?? null
}

function toKamaitachiLamp(comboFlag: ComboFlag | null | undefined, achievementInt: number): KamaitachiLamp {
  switch (comboFlag) {
    case 'app':
      return 'ALL PERFECT+'
    case 'ap':
      return 'ALL PERFECT'
    case 'fcp':
      return 'FULL COMBO+'
    case 'fc':
      return 'FULL COMBO'
    default:
      return achievementInt >= CLEAR_ACHIEVEMENT_INT ? 'CLEAR' : 'FAILED'
  }
}

function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`
  }
  return value
}

function formatCsvInternalLevel(
  sheet: VersionedSheet,
  catalogVersion: VersionEnum,
  options?: ScoresCsvExportOptions,
): string {
  if (sheet.isTypeUtage || isUtageType(sheet.type)) return ''
  const level =
    options?.version || options?.region
      ? sheetLevelOn(sheet, { version: options.version ?? catalogVersion, region: options.region }).internalLevelValue
      : sheet.internalLevelValue
  return Number.isFinite(level) && level > 0 ? level.toFixed(1) : ''
}

/**
 * Serializes score entries to Kamaitachi `BATCH-MANUAL` JSON (`maimaidx`).
 *
 * Entries are sorted deterministically by `sheetId` ascending before mapping.
 * `utage` / `utage2p` charts and entries missing from `catalog` are skipped and counted.
 */
export function serializeKamaitachiBatchManual(
  entries: readonly ScoreExportEntry[],
  catalog: SongCatalog,
  _options?: Record<string, never>,
): KamaitachiBatchManualExportResult {
  const scores: KamaitachiBatchManualScore[] = []
  let skippedUtageCount = 0
  let skippedUnmappedCount = 0

  for (const entry of sortEntriesBySheetId(entries)) {
    const sheet = catalog.getById(entry.sheetId)
    if (!sheet) {
      skippedUnmappedCount++
      continue
    }
    if (sheet.isTypeUtage || isUtageType(sheet.type)) {
      skippedUtageCount++
      continue
    }

    const achievementInt = resolveAchievementInt(entry)
    const difficulty = toKamaitachiDifficulty(sheet.type, sheet.difficulty)
    if (achievementInt === null || !difficulty) {
      skippedUnmappedCount++
      continue
    }

    const percent = fromAchievementInt(achievementInt)
    const lamp = toKamaitachiLamp(entry.comboFlag, achievementInt)
    const song = catalog.getSong(sheet.songId)

    if (typeof sheet.internalId === 'number' && Number.isFinite(sheet.internalId)) {
      scores.push({
        identifier: String(sheet.internalId),
        matchType: 'inGameID',
        difficulty,
        percent,
        lamp,
      })
    } else {
      scores.push({
        identifier: song?.title ?? sheet.title,
        matchType: 'songTitle',
        artist: song?.artist ?? sheet.artist,
        difficulty,
        percent,
        lamp,
      })
    }
  }

  const document: KamaitachiBatchManualDocument = {
    meta: { ...KAMAITACHI_BATCH_MANUAL_META },
    scores,
  }

  return {
    document,
    json: JSON.stringify(document, null, 2),
    exportedCount: scores.length,
    skippedUtageCount,
    skippedUnmappedCount,
  }
}

/**
 * Serializes score entries to RFC 4180 UTF-8 CSV with `\n` line endings and an optional UTF-8 BOM (default `true`).
 *
 * Entries are sorted deterministically by `sheetId` ascending. Sheets missing from `catalog` (or with invalid
 * achievements) are skipped and counted in `skippedUnmappedCount`.
 */
export function serializeScoresCsv(
  entries: readonly ScoreExportEntry[],
  catalog: SongCatalog,
  options?: ScoresCsvExportOptions,
): ScoresCsvExportResult {
  const lines: string[] = [SCORE_CSV_HEADER]
  let exportedCount = 0
  let skippedUnmappedCount = 0

  for (const entry of sortEntriesBySheetId(entries)) {
    const sheet = catalog.getById(entry.sheetId)
    if (!sheet) {
      skippedUnmappedCount++
      continue
    }

    const achievementInt = resolveAchievementInt(entry)
    if (achievementInt === null) {
      skippedUnmappedCount++
      continue
    }

    const song = catalog.getSong(sheet.songId)
    const fields = [
      sheet.id,
      sheet.songId,
      song?.title ?? sheet.title,
      sheet.type,
      sheet.difficulty,
      formatCsvInternalLevel(sheet, catalog.version, options),
      formatAchievementInt(achievementInt),
      typeof entry.dxScore === 'number' && Number.isFinite(entry.dxScore) ? String(entry.dxScore) : '',
      entry.comboFlag ?? '',
      entry.syncFlag ?? '',
      resolveBest50Bucket(entry) ?? '',
      resolveSource(entry) ?? '',
      resolveVerification(entry) ?? '',
    ]

    lines.push(fields.map(escapeCsvField).join(','))
    exportedCount++
  }

  const bom = options?.bom ?? true
  const csv = (bom ? '\uFEFF' : '') + lines.join('\n')

  return {
    csv,
    exportedCount,
    skippedUnmappedCount,
  }
}