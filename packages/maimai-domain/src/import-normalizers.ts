import { DifficultyEnum, TypeEnum } from '@gekichumai/dxdata'
import { match } from 'ts-pattern'
import { toAchievementInt } from './achievement.ts'
import { mintRatingEntry } from './rating-entries.ts'
import { scoreValidationChartOf, validateScore, type DxRules, type ScoreValidationRule } from './score-validation.ts'
import type { SongCatalog } from './song-catalog'
import type {
  Best50Bucket,
  ComboFlag,
  ImportProvider,
  ImportWarning,
  LegacySongIdMap,
  ProviderMusicIdMap,
  RatingEntry,
  RatingEntryFields,
  SyncFlag,
  VersionedSheet,
} from './types'

export interface RatingImportResult {
  entries: RatingEntry[]
  warnings: ImportWarning[]
}

/** How the validator checked one resolved row: whether the DX rules ran on its sheet, or which check skipped them */
export interface ImportScoreCheck {
  sheetId: string
  dxRules: DxRules
}

/**
 * What a normalizer returns: the import, and one check per row that reached the validator, in row order. A test of a
 * skipped rule asserts the check's reason, so a fixture that skips the rule for another reason fails.
 */
export interface NormalizedImport extends RatingImportResult {
  checks: ImportScoreCheck[]
}

/** A normalized entry with its achievement as an integer in 1/10000 % (see `achievement.ts`) */
export type RatingEntryWithAchievementInt = RatingEntry & { achievementInt: number }

export interface RatingImportResultWithAchievementInt {
  entries: RatingEntryWithAchievementInt[]
  warnings: ImportWarning[]
}

/**
 * The integer achievement (1/10000 %) of a normalized entry, or `null` when it is out of range. Exact for every
 * normalizer: integer-scaled sources (maimai NET, AquaDX, MuNET, Aqua SQLite) round-trip unchanged, and float
 * sources (LXNS, Diving-Fish) round half-even on the decimal the provider sent.
 */
export function ratingEntryAchievementInt(entry: Pick<RatingEntry, 'achievementRate'>): number | null {
  return toAchievementInt(entry.achievementRate)
}

/**
 * Adds `achievementInt` to the entries of a normalizer result, for cloud-save imports. The result of the
 * normalizer itself is left as is; an entry whose achievement has no valid integer becomes an
 * `invalid-achievement` warning.
 */
export function withAchievementInt(result: RatingImportResult): RatingImportResultWithAchievementInt {
  const entries: RatingEntryWithAchievementInt[] = []
  const warnings = [...result.warnings]

  for (const entry of result.entries) {
    const achievementInt = ratingEntryAchievementInt(entry)
    if (achievementInt === null) {
      const provider = entry.source?.provider
      if (provider) {
        warnings.push({
          provider,
          code: 'invalid-achievement',
          message: `Invalid ${provider} achievement: ${String(entry.achievementRate)}`,
          row: entry,
        })
      }
      continue
    }
    entries.push({ ...entry, achievementInt })
  }

  return { entries, warnings }
}

type ImportRowResult = ({ entry: RatingEntryFields } | { warning: ImportWarning } | { skipped: true }) & {
  check?: ImportScoreCheck
}

/**
 * Level index: 0 BASIC, 1 ADVANCED, 2 EXPERT, 3 MASTER, 4 Re:MASTER. LXNS, Diving-Fish, MuNET, AquaDX
 * (`userMusicDetailList[].level`) and the Aqua SQLite `level` column all use it. UTAGE (5 and up) has no
 * rating-eligible difficulty. See gekichumai/meta#55.
 */
const LEVEL_INDEX_TO_DIFFICULTY: Partial<Record<number, DifficultyEnum>> = {
  0: DifficultyEnum.Basic,
  1: DifficultyEnum.Advanced,
  2: DifficultyEnum.Expert,
  3: DifficultyEnum.Master,
  4: DifficultyEnum.ReMaster,
}

/** The difficulty of a level index (0 = BASIC … 4 = Re:MASTER), or `undefined` for anything else */
export function difficultyFromLevelIndex(level: number): DifficultyEnum | undefined {
  return LEVEL_INDEX_TO_DIFFICULTY[level]
}

const COMBO_FLAG_RANK: Record<NonNullable<ComboFlag>, number> = {
  fc: 1,
  fcp: 2,
  ap: 3,
  app: 4,
}

const SYNC_FLAG_RANK: Record<NonNullable<SyncFlag>, number> = {
  sync: 1,
  fs: 2,
  fsp: 3,
  fsd: 4,
  fsdp: 5,
}

/** Aqua `combo_status` / AquaDX `comboStatus`: 0 none, 1 FC, 2 FC+, 3 AP, 4 AP+. See gekichumai/meta#54. */
const AQUA_COMBO_STATUS_TO_FLAG: Record<number, ComboFlag> = {
  0: null,
  1: 'fc',
  2: 'fcp',
  3: 'ap',
  4: 'app',
}

/**
 * Aqua `sync_status` / AquaDX `syncStatus`: 0 none, 1 FS, 2 FS+, 3 FDX, 4 FDX+, 5 SYNC PLAY. SYNC PLAY is the last
 * value, not the first. See gekichumai/meta#54.
 */
const AQUA_SYNC_STATUS_TO_FLAG: Record<number, SyncFlag> = {
  0: null,
  1: 'fs',
  2: 'fsp',
  3: 'fsd',
  4: 'fsdp',
  5: 'sync',
}

export interface LxnsScoreRow {
  id: number
  songName: string
  level: string
  levelIndex: number
  achievements: number
  fc: string | null
  fs: string | null
  type: string
  dxScore?: number
}

export function normalizeLxnsScores(catalog: SongCatalog, rows: LxnsScoreRow[]): NormalizedImport {
  return finalizeImport(
    rows.map((row) => {
      if (row.type === 'utage') {
        return missing('lxns', row, 'sheet-not-found', `UTAGE score is not rating eligible: ${row.songName}`)
      }

      const difficulty = difficultyFromLevelIndex(row.levelIndex)
      if (!difficulty) return missing('lxns', row, 'invalid-difficulty', `Unknown LXNS level index: ${row.levelIndex}`)

      const type = normalizeStandardDxType(row.type)
      if (!type) return missing('lxns', row, 'invalid-type', `Unknown LXNS chart type: ${row.type}`)

      const achievement = validateAchievement('lxns', row, row.achievements, 1)
      if ('warning' in achievement) return achievement

      const sheet = catalog.resolveReference({ kind: 'title', title: row.songName, type, difficulty })
      if (!sheet) {
        return missing('lxns', row, 'sheet-not-found', `No sheet found for ${row.songName} (${type}/${difficulty})`)
      }

      return checked('lxns', row, catalog, sheet, {
        entry: {
          sheetId: sheet.id,
          identity: sheet.identity,
          achievementRate: achievement.rate,
          comboFlag: normalizeCombo(row.fc) ?? null,
          syncFlag: normalizeSync(row.fs) ?? null,
          ...dxScoreField(row.dxScore),
          source: { provider: 'lxns', providerId: row.id, providerSongName: row.songName },
        },
        raw: { comboFlag: row.fc, syncFlag: row.fs },
      })
    }),
  )
}

export interface MaimaiNetRecordRow {
  sheet: { songId: string; type: string; difficulty: string }
  achievement: { rate: number; dxScore: { achieved: number; total: number }; flags: string[] }
}

export function normalizeMaimaiNetRecords(catalog: SongCatalog, rows: MaimaiNetRecordRow[]): NormalizedImport {
  return finalizeImport(
    rows.map((row) => {
      const type = normalizeStandardDxType(row.sheet.type)
      const difficulty = Object.values(DifficultyEnum).includes(row.sheet.difficulty as DifficultyEnum)
        ? (row.sheet.difficulty as DifficultyEnum)
        : null
      if (!type) return missing('maimai-net', row, 'invalid-type', `Unknown MaimaiNET chart type: ${row.sheet.type}`)
      if (!difficulty) {
        return missing('maimai-net', row, 'invalid-difficulty', `Unknown MaimaiNET difficulty: ${row.sheet.difficulty}`)
      }

      const achievement = validateAchievement('maimai-net', row, row.achievement.rate, 10000)
      if ('warning' in achievement) return achievement

      const sheet = catalog.resolveReference({ kind: 'title', title: row.sheet.songId, type, difficulty })
      if (!sheet) {
        return missing(
          'maimai-net',
          row,
          'sheet-not-found',
          `No sheet found for ${row.sheet.songId} (${type}/${difficulty})`,
        )
      }

      return checked('maimai-net', row, catalog, sheet, {
        entry: {
          sheetId: sheet.id,
          identity: sheet.identity,
          achievementRate: achievement.rate,
          comboFlag: extractNetCombo(row.achievement.flags),
          syncFlag: extractNetSync(row.achievement.flags),
          ...dxScoreField(row.achievement.dxScore?.achieved),
          source: { provider: 'maimai-net', providerSongName: row.sheet.songId },
        },
        // maimai NET shows `achieved / total`: the total is the chart's maximum as the player's region has it
        raw: { sourceMaxDxScore: row.achievement.dxScore?.total },
      })
    }),
  )
}

export interface DivingFishRow {
  bucket?: Best50Bucket
  achievements: number
  fc: string | null
  fs: string | null
  level_index: number
  title: string
  type: string
  song_id: number
  dxScore?: number
}

export interface DivingFishB50ChartHint {
  song_id?: number
  title?: string
  type: string
  level_index: number
}

export interface DivingFishB50Charts {
  dx?: readonly DivingFishB50ChartHint[]
  sd?: readonly DivingFishB50ChartHint[]
}

export interface NormalizeDivingFishOptions {
  /** Best 50 `charts` (`dx` -> `'b15'`, `sd` -> `'b35'`) overlaid onto full-catalog records when rows lack `bucket`. */
  b50?: DivingFishB50Charts | null
  /** Omit rows without a positive `dxScore` as `masked-score` warnings (used for server verified imports). */
  skipMasked?: boolean
}

function buildDivingFishBucketLookup(b50: DivingFishB50Charts | null | undefined) {
  const bySongId = new Map<string, Best50Bucket>()
  const byTitle = new Map<string, Best50Bucket>()
  if (!b50) return { bySongId, byTitle }

  for (const [bucket, charts] of [
    ['b15', b50.dx ?? []],
    ['b35', b50.sd ?? []],
  ] as const) {
    for (const chart of charts) {
      const normalizedType = chart.type.toLowerCase()
      if (typeof chart.song_id === 'number' && Number.isInteger(chart.song_id) && chart.song_id > 0) {
        bySongId.set(`${chart.song_id}\u0000${normalizedType}\u0000${chart.level_index}`, bucket)
      }
      if (typeof chart.title === 'string' && chart.title.length > 0) {
        byTitle.set(`${chart.title}\u0000${normalizedType}\u0000${chart.level_index}`, bucket)
      }
    }
  }
  return { bySongId, byTitle }
}

export function normalizeDivingFishRows(
  catalog: SongCatalog,
  rows: DivingFishRow[],
  options?: NormalizeDivingFishOptions,
): NormalizedImport {
  const buckets = buildDivingFishBucketLookup(options?.b50)
  const skipMasked = options?.skipMasked === true

  return finalizeImport(
    rows.map((row) => {
      if (skipMasked && (!row.dxScore || row.dxScore <= 0)) {
        return missing(
          'diving-fish',
          null,
          'masked-score',
          'Diving-Fish row without a DX score (score mask): the achievement may be rounded',
        )
      }

      const difficulty = difficultyFromLevelIndex(row.level_index)
      const type = normalizeDivingFishType(row.type)
      if (!difficulty) {
        return missing('diving-fish', row, 'invalid-difficulty', `Unknown Diving Fish level index: ${row.level_index}`)
      }
      if (!type) return missing('diving-fish', row, 'invalid-type', `Unknown Diving Fish chart type: ${row.type}`)

      const achievement = validateAchievement('diving-fish', row, row.achievements, 1)
      if ('warning' in achievement) return achievement

      const sheet =
        catalog.resolveReference({ kind: 'internal-id', internalId: row.song_id, type, difficulty }) ??
        catalog.resolveReference({ kind: 'title', title: row.title, type, difficulty })
      if (!sheet) {
        return missing('diving-fish', row, 'sheet-not-found', `No sheet found for ${row.title} (${type}/${difficulty})`)
      }

      const normalizedType = row.type.toLowerCase()
      const best50Bucket =
        row.bucket ??
        (row.song_id > 0
          ? buckets.bySongId.get(`${row.song_id}\u0000${normalizedType}\u0000${row.level_index}`)
          : undefined) ??
        buckets.byTitle.get(`${row.title}\u0000${normalizedType}\u0000${row.level_index}`)

      return checked('diving-fish', row, catalog, sheet, {
        entry: {
          sheetId: sheet.id,
          identity: sheet.identity,
          achievementRate: achievement.rate,
          comboFlag: normalizeCombo(row.fc) ?? null,
          syncFlag: normalizeSync(row.fs) ?? null,
          ...dxScoreField(row.dxScore),
          source: {
            provider: 'diving-fish',
            providerId: row.song_id,
            providerSongName: row.title,
            best50Bucket,
          },
        },
        raw: { comboFlag: row.fc, syncFlag: row.fs },
      })
    }),
  )
}

export interface AquaDxRow {
  musicId: string | number
  /** Level index (0 = BASIC … 4 = Re:MASTER) */
  level: number
  achievement: number
  /** 0 none … 4 AP+ */
  comboStatus?: number | string | null
  /** 0 none, 1 FS … 4 FDX+, 5 SYNC PLAY */
  syncStatus?: number | string | null
  /** Plays of the chart, when the export has it: a score with 0 plays is impossible (R8) */
  playCount?: number | null
}

export function normalizeAquaDxRows(
  catalog: SongCatalog,
  rows: AquaDxRow[],
  map: ProviderMusicIdMap,
  legacySongIds?: LegacySongIdMap,
): NormalizedImport {
  return finalizeImport(
    rows.map((row) => {
      const difficulty = difficultyFromLevelIndex(row.level)
      if (!difficulty) return missing('aqua-dx', row, 'invalid-difficulty', `Unknown AquaDX level: ${row.level}`)

      if (shouldSkipProviderMusicId(row.musicId, map)) return skipped()

      const achievement = validateAchievement('aqua-dx', row, row.achievement, 10000)
      if ('warning' in achievement) return achievement

      const sheet = catalog.resolveReference({
        kind: 'provider-music-id',
        musicId: row.musicId,
        difficulty,
        map,
        legacySongIds,
      })
      if (!sheet) return missing('aqua-dx', row, 'sheet-not-found', `No sheet found for AquaDX music id ${row.musicId}`)

      return checked('aqua-dx', row, catalog, sheet, {
        entry: {
          sheetId: sheet.id,
          identity: sheet.identity,
          achievementRate: achievement.rate,
          comboFlag: normalizeAquaComboStatus(row.comboStatus ?? null) ?? null,
          syncFlag: normalizeAquaSyncStatus(row.syncStatus ?? null) ?? null,
          source: { provider: 'aqua-dx', providerId: row.musicId },
        },
        raw: {
          comboFlag: row.comboStatus,
          syncFlag: row.syncStatus,
          playCount: typeof row.playCount === 'number' ? row.playCount : null,
        },
      })
    }),
  )
}

export interface MuNetRow {
  musicId: string | number
  level: number
  achievement: number
}

export function normalizeMuNetRows(
  catalog: SongCatalog,
  rows: MuNetRow[],
  map: ProviderMusicIdMap,
  legacySongIds?: LegacySongIdMap,
): NormalizedImport {
  return finalizeImport(
    rows.map((row) => {
      const difficulty = difficultyFromLevelIndex(row.level)
      if (!difficulty) return missing('mu-net', row, 'invalid-difficulty', `Unknown MuNET level: ${row.level}`)

      if (shouldSkipProviderMusicId(row.musicId, map)) return skipped()

      const achievement = validateAchievement('mu-net', row, row.achievement, 10000)
      if ('warning' in achievement) return achievement

      const sheet = catalog.resolveReference({
        kind: 'provider-music-id',
        musicId: row.musicId,
        difficulty,
        map,
        legacySongIds,
      })
      if (!sheet) return missing('mu-net', row, 'sheet-not-found', `No sheet found for MuNET music id ${row.musicId}`)

      return checked('mu-net', row, catalog, sheet, {
        entry: {
          sheetId: sheet.id,
          identity: sheet.identity,
          achievementRate: achievement.rate,
          source: { provider: 'mu-net', providerId: row.musicId },
        },
      })
    }),
  )
}

export interface AquaSqliteGameplayRow {
  id: number
  music_id: number
  level: DifficultyEnum
  achievement: number
  user_id: number
  type: TypeEnum
  combo_status?: number | string | null
  sync_status?: number | string | null
}

export function normalizeAquaSqliteRows(
  catalog: SongCatalog,
  input: { selectedUserId: number; gameplays: AquaSqliteGameplayRow[] },
): NormalizedImport {
  return finalizeImport(
    input.gameplays
      .filter((row) => row.user_id === input.selectedUserId)
      .map((row) => {
        const achievement = validateAchievement('aqua-sqlite', row, row.achievement, 10000)
        if ('warning' in achievement) return achievement

        const sheet = catalog.resolveReference({
          kind: 'internal-id',
          internalId: row.music_id,
          type: row.type,
          difficulty: row.level,
        })
        if (!sheet) {
          return missing(
            'aqua-sqlite',
            row,
            'sheet-not-found',
            `No sheet found for Aqua SQLite music id ${row.music_id}`,
          )
        }

        return checked('aqua-sqlite', row, catalog, sheet, {
          entry: {
            sheetId: sheet.id,
            identity: sheet.identity,
            achievementRate: achievement.rate,
            comboFlag: normalizeAquaComboStatus(row.combo_status ?? null) ?? null,
            syncFlag: normalizeAquaSyncStatus(row.sync_status ?? null) ?? null,
            source: { provider: 'aqua-sqlite', providerId: row.music_id },
          },
          raw: { comboFlag: row.combo_status, syncFlag: row.sync_status },
        })
      }),
  )
}

export interface MaishiftRecordRow {
  chartId: number
  title: string
  /** `STANDARD` or `DX` */
  type: string
  /** `BASIC`, `ADVANCED`, `EXPERT`, `MASTER` or `RE_MASTER` */
  difficulty: string
  /** Display level, e.g. `13+` */
  level: string
  /** Chart constant × 10 (`134` is `13.4`) */
  internalLevel: number
  /** Integer achievement in 1/10000 % (`1005000` is `100.5000%`) */
  achievement: number
  combo: string
  sync: string
  dxScore?: number
  dxScoreMax?: number
}

export interface MaishiftBestBuckets {
  new: readonly number[]
  old: readonly number[]
}

export interface MaishiftSongInfo {
  id?: number
  title: string
  artist?: string | null
  type: string
  charts: readonly { id: number }[]
}

/**
 * Normalizes maishift records onto catalog charts, matching `dxrating-ios`'s `MaishiftScoreNormalizer`:
 * resolves by title (exact, then NFKC/lowercase/whitespace-stripped loose key) + type + difficulty,
 * breaking ties by display `level` -> `artist` from `maishiftSongs` -> `internalLevel` (× 10).
 */
export function normalizeMaishiftRecords(
  catalog: SongCatalog,
  records: readonly MaishiftRecordRow[],
  best: MaishiftBestBuckets,
  maishiftSongs: readonly MaishiftSongInfo[] = [],
): NormalizedImport {
  const newCharts = new Set(best.new)
  const oldCharts = new Set(best.old)
  const artistsByChartId = new Map<number, string>()
  for (const song of maishiftSongs) {
    if (!song.artist) continue
    for (const chart of song.charts) {
      artistsByChartId.set(chart.id, song.artist)
    }
  }

  const index = buildMaishiftCatalogIndex(catalog)

  return finalizeImport(
    records.map((row) => {
      const type = normalizeMaishiftSheetType(row.type)
      if (!type) {
        return missing(
          'maishift',
          row,
          'invalid-type',
          row.type.toUpperCase() === 'UTAGE'
            ? `UTAGE score is not rating eligible: ${row.title}`
            : `Unknown maishift chart type: ${row.type}`,
        )
      }

      const difficulty = normalizeMaishiftDifficulty(row.difficulty)
      if (!difficulty) {
        return missing(
          'maishift',
          row,
          'invalid-difficulty',
          row.difficulty.toUpperCase() === 'UTAGE'
            ? `UTAGE score is not rating eligible: ${row.title}`
            : `Unknown maishift difficulty: ${row.difficulty}`,
        )
      }

      const achievement = validateAchievement('maishift', row, row.achievement, 10000)
      if ('warning' in achievement) return achievement

      const sheet = resolveMaishiftSheet(index, row, type, difficulty, artistsByChartId.get(row.chartId))
      if (!sheet) {
        return missing('maishift', row, 'sheet-not-found', `No sheet found for ${row.title} (${type}/${difficulty})`)
      }

      const comboFlag = normalizeMaishiftCombo(row.combo)
      const syncFlag = normalizeMaishiftSync(row.sync)
      const best50Bucket: Best50Bucket | undefined = newCharts.has(row.chartId)
        ? 'b15'
        : oldCharts.has(row.chartId)
          ? 'b35'
          : undefined

      return checked('maishift', row, catalog, sheet, {
        entry: {
          sheetId: sheet.id,
          identity: sheet.identity,
          achievementRate: achievement.rate,
          comboFlag: comboFlag ?? null,
          syncFlag: syncFlag ?? null,
          ...dxScoreField(row.dxScore),
          source: {
            provider: 'maishift',
            providerId: row.chartId,
            providerSongName: row.title,
            ...(best50Bucket ? { best50Bucket } : {}),
          },
        },
        raw: {
          comboFlag: comboFlag === undefined ? row.combo : null,
          syncFlag: syncFlag === undefined ? row.sync : null,
          sourceMaxDxScore:
            typeof row.dxScoreMax === 'number' && Number.isSafeInteger(row.dxScoreMax) && row.dxScoreMax > 0
              ? row.dxScoreMax
              : undefined,
        },
      })
    }),
  )
}

function finalizeImport(results: ImportRowResult[]): NormalizedImport {
  const warnings = results.flatMap((result) => ('warning' in result ? [result.warning] : []))
  const checks = results.flatMap((result) => (result.check ? [result.check] : []))
  const bySheetId = new Map<string, RatingEntryFields>()

  for (const result of results) {
    if (!('entry' in result)) continue

    const existing = bySheetId.get(result.entry.sheetId)
    if (!existing) {
      bySheetId.set(result.entry.sheetId, result.entry)
    } else {
      bySheetId.set(result.entry.sheetId, mergeDuplicateEntry(existing, result.entry))
    }
  }

  return { entries: [...bySheetId.values()].map(mintRatingEntry), warnings, checks }
}

function missing(
  provider: ImportProvider,
  row: unknown,
  code: ImportWarning['code'],
  message: string,
): { warning: ImportWarning } {
  return { warning: { provider, code, message, row } }
}

function skipped(): { skipped: true } {
  return { skipped: true }
}

function shouldSkipProviderMusicId(musicId: string | number, map: ProviderMusicIdMap): boolean {
  return map[String(musicId)]?.ver === '24000'
}

function validateAchievement(
  provider: ImportProvider,
  row: unknown,
  value: number,
  scale: number,
): { rate: number } | { warning: ImportWarning } {
  const rate = normalizeAchievement(value, scale)
  if (rate === null) {
    // Above 101% is a number, just not a possible one on a rating chart (UTAGE never gets this far): R1
    if (Number.isFinite(value) && value / scale > 101) {
      return impossible(provider, row, null, ['R1'], `${String(value / scale)}% is above 101%`)
    }
    return missing(provider, row, 'invalid-achievement', `Invalid ${provider} achievement: ${String(value)}`)
  }

  return { rate }
}

function impossible(
  provider: ImportProvider,
  row: unknown,
  sheetId: string | null,
  rules: ScoreValidationRule[],
  detail: string,
): { warning: ImportWarning } {
  return {
    warning: {
      provider,
      code: 'impossible-score',
      message: `Impossible ${provider} score (${rules.join(', ')}): ${detail}`,
      row,
      ...(sheetId ? { sheetId } : {}),
      rules,
    },
  }
}

interface CheckedEntry {
  entry: RatingEntryFields
  /**
   * What the source sent where the entry keeps less: a combo or sync value the normalizer did not recognize (the
   * entry has `null`), the play count, the chart's maximum DX score as the source shows it
   */
  raw?: { comboFlag?: unknown; syncFlag?: unknown; playCount?: number | null; sourceMaxDxScore?: number | null }
}

/**
 * Runs the import validator (gekichumai/meta#82) on a resolved entry: an impossible one becomes an
 * `impossible-score` warning carrying the broken rules, never a clamped entry.
 */
function checked(
  provider: ImportProvider,
  row: unknown,
  catalog: SongCatalog,
  sheet: VersionedSheet,
  { entry, raw = {} }: CheckedEntry,
): ImportRowResult {
  const achievement = toAchievementInt(entry.achievementRate)
  // `withAchievementInt` reports an achievement with no integer form
  if (achievement === null) return { entry }
  // CN providers skip the DX rules: their charts' note counts often differ from dxdata's
  const chart = scoreValidationChartOf(catalog, sheet, { provider, sourceMaxDxScore: raw.sourceMaxDxScore })
  const check: ImportScoreCheck = { sheetId: sheet.id, dxRules: chart.dxRules }
  const rules = validateScore(
    {
      achievement,
      comboFlag: entry.comboFlag == null ? unknownOrNone(raw.comboFlag) : entry.comboFlag,
      syncFlag: entry.syncFlag == null ? unknownOrNone(raw.syncFlag) : entry.syncFlag,
      dxScore: entry.dxScore,
      playCount: raw.playCount,
    },
    chart,
  )
  if (rules.length === 0) return { entry, check }
  return { ...impossible(provider, row, sheet.id, rules, `${sheet.id} at ${String(entry.achievementRate)}%`), check }
}

/**
 * A source value the entry turned into `null`: `null` when it means "none" (absent, an empty string, Aqua's status
 * 0), otherwise the value itself, which the validator reports as unknown (R2)
 */
function unknownOrNone(value: unknown): unknown {
  if (value === undefined || value === null || value === '' || value === 0 || value === '0') return null
  return value
}

function normalizeAchievement(value: number, scale: number): number | null {
  if (!Number.isFinite(value)) return null

  const rate = value / scale
  if (rate < 0 || rate > 101) return null
  return rate
}

function mergeDuplicateEntry(existing: RatingEntryFields, candidate: RatingEntryFields): RatingEntryFields {
  const preferred = compareEntry(candidate, existing) > 0 ? candidate : existing
  const other = preferred === candidate ? existing : candidate

  return {
    ...preferred,
    source: mergeSource(preferred.source, other.source),
  }
}

function compareEntry(a: RatingEntryFields, b: RatingEntryFields): number {
  if (a.achievementRate !== b.achievementRate) return a.achievementRate - b.achievementRate

  const comboDifference = comboRank(a.comboFlag) - comboRank(b.comboFlag)
  if (comboDifference !== 0) return comboDifference

  return syncRank(a.syncFlag) - syncRank(b.syncFlag)
}

function comboRank(flag: ComboFlag | undefined): number {
  return flag ? COMBO_FLAG_RANK[flag] : 0
}

function syncRank(flag: SyncFlag | undefined): number {
  return flag ? SYNC_FLAG_RANK[flag] : 0
}

function mergeSource(base: RatingEntry['source'], fallback: RatingEntry['source']): RatingEntry['source'] {
  if (!base) return fallback
  if (!fallback) return base

  return {
    ...base,
    providerId: base.providerId ?? fallback.providerId,
    providerSongName: base.providerSongName ?? fallback.providerSongName,
    best50Bucket: base.best50Bucket ?? fallback.best50Bucket,
  }
}

/** `{ dxScore }` when the provider reported a DX score (a non-negative integer), otherwise nothing */
function dxScoreField(value: unknown): { dxScore?: number } {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? { dxScore: value } : {}
}

/** The combo flag of a provider value: `null` for none (`null`, `''`), `undefined` for a value it does not know */
function normalizeCombo(value: string | null): ComboFlag | undefined {
  if (value === null || value === '') return null
  if (value === 'fc' || value === 'fcp' || value === 'ap' || value === 'app') return value
  return undefined
}

/** The sync flag of a provider value: `null` for none (`null`, `''`), `undefined` for a value it does not know */
function normalizeSync(value: string | null): SyncFlag | undefined {
  if (value === null || value === '') return null
  if (value === 'fs' || value === 'fsp' || value === 'fsd' || value === 'fsdp' || value === 'sync') return value
  return undefined
}

/** A status number, also accepted as a decimal string (`"3"`) */
function statusNumber(value: number | string): number | null {
  if (typeof value === 'number') return value
  return /^\d+$/.test(value.trim()) ? Number(value.trim()) : null
}

function normalizeAquaComboStatus(value: number | string | null): ComboFlag | undefined {
  if (value === null) return null
  const status = statusNumber(value)
  if (status !== null) return status in AQUA_COMBO_STATUS_TO_FLAG ? AQUA_COMBO_STATUS_TO_FLAG[status]! : undefined
  return normalizeCombo(value as string)
}

function normalizeAquaSyncStatus(value: number | string | null): SyncFlag | undefined {
  if (value === null) return null
  const status = statusNumber(value)
  if (status !== null) return status in AQUA_SYNC_STATUS_TO_FLAG ? AQUA_SYNC_STATUS_TO_FLAG[status]! : undefined
  return normalizeSync(value as string)
}

function normalizeStandardDxType(value: string): typeof TypeEnum.STD | typeof TypeEnum.DX | null {
  return match(value)
    .returnType<typeof TypeEnum.STD | typeof TypeEnum.DX | null>()
    .with('standard', () => TypeEnum.STD)
    .with('dx', () => TypeEnum.DX)
    .otherwise(() => null)
}

function normalizeDivingFishType(value: string): typeof TypeEnum.STD | typeof TypeEnum.DX | null {
  return match(value.toLowerCase())
    .returnType<typeof TypeEnum.STD | typeof TypeEnum.DX | null>()
    .with('sd', () => TypeEnum.STD)
    .with('dx', () => TypeEnum.DX)
    .otherwise(() => null)
}

export function extractNetCombo(flags: string[]): ComboFlag {
  if (flags.includes('allPerfect+')) return 'app'
  if (flags.includes('allPerfect')) return 'ap'
  if (flags.includes('fullCombo+')) return 'fcp'
  if (flags.includes('fullCombo')) return 'fc'
  return null
}

export function extractNetSync(flags: string[]): SyncFlag {
  if (flags.includes('fullSyncDX+')) return 'fsdp'
  if (flags.includes('fullSyncDX')) return 'fsd'
  if (flags.includes('fullSync+')) return 'fsp'
  if (flags.includes('fullSync')) return 'fs'
  if (flags.includes('syncPlay')) return 'sync'
  return null
}

function maishiftLooseKey(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

function normalizeMaishiftSheetType(value: string): typeof TypeEnum.STD | typeof TypeEnum.DX | null {
  switch (value.toUpperCase()) {
    case 'STANDARD':
    case 'STD':
      return TypeEnum.STD
    case 'DX':
      return TypeEnum.DX
    default:
      return null
  }
}

function normalizeMaishiftDifficulty(value: string): DifficultyEnum | null {
  switch (value.toUpperCase()) {
    case 'BASIC':
      return DifficultyEnum.Basic
    case 'ADVANCED':
      return DifficultyEnum.Advanced
    case 'EXPERT':
      return DifficultyEnum.Expert
    case 'MASTER':
      return DifficultyEnum.Master
    case 'RE_MASTER':
    case 'REMASTER':
      return DifficultyEnum.ReMaster
    default:
      return null
  }
}

function normalizeMaishiftCombo(value: string | null | undefined): ComboFlag | undefined {
  if (value === null || value === undefined) return null
  switch (value.trim().toUpperCase()) {
    case '':
    case 'PLAYED':
    case 'NONE':
      return null
    case 'FULL_COMBO':
      return 'fc'
    case 'FULL_COMBO_PLUS':
      return 'fcp'
    case 'ALL_PERFECT':
      return 'ap'
    case 'ALL_PERFECT_PLUS':
      return 'app'
    default:
      return undefined
  }
}

function normalizeMaishiftSync(value: string | null | undefined): SyncFlag | undefined {
  if (value === null || value === undefined) return null
  switch (value.trim().toUpperCase()) {
    case '':
    case 'PLAYED':
    case 'NONE':
      return null
    case 'SYNC_PLAY':
      return 'sync'
    case 'FULL_SYNC':
      return 'fs'
    case 'FULL_SYNC_PLUS':
      return 'fsp'
    case 'FULL_SYNC_DX':
      return 'fsd'
    case 'FULL_SYNC_DX_PLUS':
      return 'fsdp'
    default:
      return undefined
  }
}

interface MaishiftCatalogIndex {
  byExact: Map<string, VersionedSheet[]>
  bySongId: Map<string, VersionedSheet[]>
  byLoose: Map<string, VersionedSheet[]>
}

function maishiftChartKey(key: string, type: TypeEnum, difficulty: DifficultyEnum): string {
  return `${key}\u0000${type}\u0000${difficulty}`
}

function pushSheet(map: Map<string, VersionedSheet[]>, key: string, sheet: VersionedSheet) {
  const existing = map.get(key)
  if (existing) existing.push(sheet)
  else map.set(key, [sheet])
}

function buildMaishiftCatalogIndex(catalog: SongCatalog): MaishiftCatalogIndex {
  const byExact = new Map<string, VersionedSheet[]>()
  const bySongId = new Map<string, VersionedSheet[]>()
  const byLoose = new Map<string, VersionedSheet[]>()

  for (const sheet of catalog.sheets) {
    if (sheet.type !== TypeEnum.STD && sheet.type !== TypeEnum.DX) continue
    const difficulty = sheet.difficulty as DifficultyEnum
    pushSheet(byExact, maishiftChartKey(sheet.title, sheet.type, difficulty), sheet)
    pushSheet(bySongId, maishiftChartKey(sheet.songId, sheet.type, difficulty), sheet)
    pushSheet(byLoose, maishiftChartKey(maishiftLooseKey(sheet.title), sheet.type, difficulty), sheet)
  }

  return { byExact, bySongId, byLoose }
}

function resolveMaishiftSheet(
  index: MaishiftCatalogIndex,
  row: MaishiftRecordRow,
  type: typeof TypeEnum.STD | typeof TypeEnum.DX,
  difficulty: DifficultyEnum,
  artist: string | undefined,
): VersionedSheet | null {
  const exactTitle = index.byExact.get(maishiftChartKey(row.title, type, difficulty)) ?? []
  const exactSongId = index.bySongId.get(maishiftChartKey(row.title, type, difficulty)) ?? []
  let matches =
    exactTitle.length > 0 && exactSongId.length > 0
      ? [...new Set([...exactTitle, ...exactSongId])]
      : exactTitle.length > 0
        ? exactTitle
        : exactSongId

  if (matches.length === 0) {
    matches = index.byLoose.get(maishiftChartKey(maishiftLooseKey(row.title), type, difficulty)) ?? []
  }

  const narrowers: Array<(candidate: VersionedSheet) => boolean> = [
    (candidate) => candidate.level === row.level,
    (candidate) => {
      if (!artist) return true
      return maishiftLooseKey(candidate.artist) === maishiftLooseKey(artist)
    },
    (candidate) => Math.abs(candidate.internalLevelValue * 10 - row.internalLevel) < 0.5,
  ]

  for (const narrower of narrowers) {
    if (matches.length <= 1) break
    const narrowed = matches.filter(narrower)
    if (narrowed.length > 0) matches = narrowed
  }

  return matches.length === 1 ? matches[0]! : null
}

export interface KamaitachiSong {
  id: string | number
  title: string
  artist?: string | null
  altTitles?: readonly string[] | null
}

export interface KamaitachiPb {
  chartID: string
  songID: string | number
  scoreData: {
    percent: number
    lamp: string
    dxScore?: number | null
    optional?: {
      dxScore?: number | null
    } | null
  }
  isPrimary?: boolean
}

export interface KamaitachiChart {
  chartID: string
  songID?: string | number
  song?: KamaitachiSong | null
  difficulty: string
  level?: string | null
  levelNum?: number | null
  isPrimary?: boolean
  data?: {
    inGameID?: number | string | null
  } | null
}

export interface KamaitachiPbsPayload {
  pbs: readonly KamaitachiPb[]
  charts: readonly KamaitachiChart[]
  songs: readonly KamaitachiSong[]
}

const KAMAITACHI_DIFFICULTY_MAP: Readonly<
  Record<string, { type: typeof TypeEnum.STD | typeof TypeEnum.DX; difficulty: DifficultyEnum }>
> = {
  Basic: { type: TypeEnum.STD, difficulty: DifficultyEnum.Basic },
  Advanced: { type: TypeEnum.STD, difficulty: DifficultyEnum.Advanced },
  Expert: { type: TypeEnum.STD, difficulty: DifficultyEnum.Expert },
  Master: { type: TypeEnum.STD, difficulty: DifficultyEnum.Master },
  'Re:Master': { type: TypeEnum.STD, difficulty: DifficultyEnum.ReMaster },
  'DX Basic': { type: TypeEnum.DX, difficulty: DifficultyEnum.Basic },
  'DX Advanced': { type: TypeEnum.DX, difficulty: DifficultyEnum.Advanced },
  'DX Expert': { type: TypeEnum.DX, difficulty: DifficultyEnum.Expert },
  'DX Master': { type: TypeEnum.DX, difficulty: DifficultyEnum.Master },
  'DX Re:Master': { type: TypeEnum.DX, difficulty: DifficultyEnum.ReMaster },
}

function normalizeKamaitachiLamp(value: string): ComboFlag | undefined {
  switch (value) {
    case 'ALL PERFECT+':
      return 'app'
    case 'ALL PERFECT':
      return 'ap'
    case 'FULL COMBO+':
      return 'fcp'
    case 'FULL COMBO':
      return 'fc'
    case 'CLEAR':
    case 'FAILED':
      return null
    default:
      return undefined
  }
}

function resolveKamaitachiSheet(
  catalog: SongCatalog,
  index: MaishiftCatalogIndex,
  chart: KamaitachiChart,
  song: KamaitachiSong | undefined,
  type: typeof TypeEnum.STD | typeof TypeEnum.DX,
  difficulty: DifficultyEnum,
): VersionedSheet | null {
  const rawInGameId = chart.data?.inGameID
  if (rawInGameId !== undefined && rawInGameId !== null && rawInGameId !== '') {
    const internalId = typeof rawInGameId === 'number' ? rawInGameId : Number(String(rawInGameId).trim())
    if (Number.isSafeInteger(internalId) && internalId >= 0) {
      const resolved = catalog.resolveReference({ kind: 'internal-id', internalId, type, difficulty })
      if (
        resolved &&
        resolved.internalId === internalId &&
        resolved.type === type &&
        resolved.difficulty === difficulty
      ) {
        return resolved
      }
    }
  }

  if (!song) return null

  const candidateTitles = [song.title, ...(song.altTitles ?? [])].filter((title) => title.length > 0)
  let matches: VersionedSheet[] = []
  for (const title of candidateTitles) {
    const exact = index.byExact.get(maishiftChartKey(title, type, difficulty))
    if (exact && exact.length > 0) {
      matches = exact
      break
    }
  }
  if (matches.length === 0) {
    for (const title of candidateTitles) {
      const loose = index.byLoose.get(maishiftChartKey(maishiftLooseKey(title), type, difficulty))
      if (loose && loose.length > 0) {
        matches = loose
        break
      }
    }
  }
  if (matches.length === 0) return null

  const narrowers: Array<(candidate: VersionedSheet) => boolean> = [
    (candidate) => {
      if (!song.artist) return true
      return maishiftLooseKey(candidate.artist) === maishiftLooseKey(song.artist)
    },
    (candidate) => {
      if (!chart.level) return true
      return candidate.level === chart.level
    },
    (candidate) => {
      if (typeof chart.levelNum !== 'number' || !Number.isFinite(chart.levelNum)) return true
      return Math.abs(candidate.internalLevelValue - chart.levelNum) < 0.05
    },
  ]

  for (const narrower of narrowers) {
    if (matches.length <= 1) break
    const narrowed = matches.filter(narrower)
    if (narrowed.length > 0) matches = narrowed
  }

  return matches.length === 1 ? matches[0]! : null
}

/**
 * Normalizes Tachi v3 `GET /api/v1/users/{user}/games/maimaidx/pbs/all` (`{ pbs, charts, songs }`) onto catalog
 * charts: primary match via `chart.data.inGameID` + type + difficulty, fallback via `song.title` / `song.altTitles`
 * disambiguated by `song.artist`, `chart.level`, and `chart.levelNum`.
 */
export function normalizeKamaitachiPbs(catalog: SongCatalog, payload: KamaitachiPbsPayload): NormalizedImport {
  const chartsById = new Map<string, KamaitachiChart>()
  for (const chart of payload.charts) chartsById.set(chart.chartID, chart)

  const songsById = new Map<string, KamaitachiSong>()
  for (const song of payload.songs) songsById.set(String(song.id), song)

  const index = buildMaishiftCatalogIndex(catalog)

  return finalizeImport(
    payload.pbs.map((pb) => {
      if (pb.isPrimary === false) return skipped()

      const chart = chartsById.get(pb.chartID)
      if (!chart) {
        return missing('kamaitachi', pb, 'sheet-not-found', `No Kamaitachi chart metadata for chartID ${pb.chartID}`)
      }
      if (chart.isPrimary === false) return skipped()

      const mappedDifficulty = Object.hasOwn(KAMAITACHI_DIFFICULTY_MAP, chart.difficulty)
        ? KAMAITACHI_DIFFICULTY_MAP[chart.difficulty]
        : undefined
      if (!mappedDifficulty) return skipped()

      const achievement = validateAchievement('kamaitachi', pb, pb.scoreData.percent, 1)
      if ('warning' in achievement) return achievement

      const song =
        songsById.get(String(pb.songID)) ??
        chart.song ??
        (chart.songID !== undefined ? songsById.get(String(chart.songID)) : undefined) ??
        undefined
      const sheet = resolveKamaitachiSheet(
        catalog,
        index,
        chart,
        song,
        mappedDifficulty.type,
        mappedDifficulty.difficulty,
      )
      if (!sheet) {
        const label = song?.title ?? `songID ${pb.songID}`
        return missing(
          'kamaitachi',
          pb,
          'sheet-not-found',
          `No sheet found for ${label} (${mappedDifficulty.type}/${mappedDifficulty.difficulty})`,
        )
      }

      const comboFlag = normalizeKamaitachiLamp(pb.scoreData.lamp)
      const dxScore = pb.scoreData.optional?.dxScore ?? pb.scoreData.dxScore

      return checked('kamaitachi', pb, catalog, sheet, {
        entry: {
          sheetId: sheet.id,
          identity: sheet.identity,
          achievementRate: achievement.rate,
          comboFlag: comboFlag ?? null,
          syncFlag: null,
          ...dxScoreField(dxScore),
          source: {
            provider: 'kamaitachi',
            providerId: pb.chartID,
            providerSongName: song?.title,
          },
        },
        raw: {
          comboFlag: comboFlag === undefined ? pb.scoreData.lamp : null,
        },
      })
    }),
  )
}