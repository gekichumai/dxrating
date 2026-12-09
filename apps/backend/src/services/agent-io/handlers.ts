import type { AgentImportProvider, RecordDTO, SaveDTO } from '@gekichumai/api-contract'
import { VERSION_SLUG_MAP, type Song, type VersionEnum } from '@gekichumai/dxdata'
import {
  calculateBest50,
  collapsePlays,
  decideManualMutation,
  evaluatePlate,
  getPlateCharts,
  getSongCatalog,
  LATEST_REGION_VERSIONS,
  listPlates,
  manualVerification,
  NOTE_BASE_SCORE,
  PLATE_KIND_LABELS,
  playlogRowTotal,
  playlogTotalNotes,
  recommendRatingRaises,
  sanitizePlaylogDetailForSheet,
  scoreValidationChartOf,
  SCORE_VALIDATION_RULE_DESCRIPTIONS,
  toRatingEntry,
  toToleranceNoteCounts,
  validateScore,
  type CollapsedPlay,
  type ManualEntryMethod,
  type PlateRegion,
  type PlaylogDetail,
  type PlaylogJudgementRow,
  type RatingEntry,
  type Region,
  type SongCatalog,
  type SongCatalogSource,
} from '@gekichumai/maimai-domain'
import { randomUUID } from 'node:crypto'
import { Clock, Effect } from 'effect'
import { Database, type DatabaseError } from '../../db/index'
import { withViewer } from '../../proofs/viewer-is'
import { McpCatalogSource } from '../application'
import { CloudSaveBadRequest, CloudSaveBusy, CloudSaveNotFound, ImportInProgress } from '../cloud-save/errors'
import { PLAYLOG_COLUMNS, type PlaylogRow } from '../cloud-save/playlogs'
import {
  parseRecordRow,
  RECORD_COLUMNS,
  RecordWriter,
  toExistingRecord,
  toRecordDTO,
  type RecordRow,
  type RecordState,
} from '../cloud-save/records'
import { listSnapshots, lockSave, saveTransaction } from '../cloud-save/saves'
import { acquireServerImport, replayOutcome, runServerImport } from '../cloud-save/server-imports'
import {
  fetchDivingFishOauthImport,
  fetchKamaitachiOauthImport,
  fetchLxnsImport,
  fetchMaishiftOauthImport,
} from '../cloud-save/upstream-imports'
import { getConnectionStatus as getDivingFishConnectionStatus } from '../diving-fish/viewer'
import { FeatureFlags } from '../feature-flags'
import { getConnectionStatus as getKamaitachiConnectionStatus } from '../kamaitachi/viewer'
import { getConnectionStatus as getLxnsConnectionStatus } from '../lxns/viewer'
import { getConnectionStatus as getMaishiftConnectionStatus } from '../maishift/viewer'
import { searchKey, type McpCatalog } from '../mcp/catalog'
import { cloudSaveRateLimits, serverImportConcurrency } from '../rate-limit'
import { AgentAuthError, AgentSaveError, AgentToolError, requireAgentScope, type AuthenticatedAgent } from './principal'
import { listAgentSaves, resolveAgentSave } from './saves'

type DatabaseService = typeof Database.Service

const SLUG_TO_VERSION = new Map<string, VersionEnum>(
  Array.from(VERSION_SLUG_MAP.entries()).map(([version, slug]) => [slug, version as VersionEnum]),
)

const DEFAULT_RECORDS_LIMIT = 50
const MAX_RECORDS_LIMIT = 200
const DEFAULT_RECOMMENDATIONS_LIMIT = 25
const DEFAULT_SNAPSHOTS_LIMIT = 30
const DEFAULT_PLAYLOGS_LIMIT = 20
const AGENT_IMPORT_TIMEOUT = '2 minutes'

export type AgentHandlerError = AgentAuthError | AgentSaveError | AgentToolError | DatabaseError

function toPlateRegion(region: Region): PlateRegion {
  return region === 'jp' || region === 'intl' || region === 'cn' ? region : 'jp'
}

function resolveEvaluationRegion(save: SaveDTO, inputRegion?: Region): Region {
  return inputRegion ?? (save.region as Region)
}

function resolveSaveVersion(save: SaveDTO, region: Region): VersionEnum {
  if (save.gameVersion) {
    const matched = SLUG_TO_VERSION.get(save.gameVersion)
    if (matched) return matched
  }
  return LATEST_REGION_VERSIONS[toPlateRegion(region)]
}

const loadCatalogs = (version: VersionEnum, region: Region) =>
  Effect.gen(function* () {
    const source = yield* McpCatalogSource
    const mcpCatalog = yield* source.current.pipe(
      Effect.mapError(
        () =>
          new AgentToolError({
            code: 'internal',
            status: 503,
            message: 'The song catalog is still loading; retry shortly.',
          }),
      ),
    )
    const document = mcpCatalog.document as unknown as SongCatalogSource
    const songCatalog = getSongCatalog(document, version, region)
    return { mcpCatalog, songCatalog }
  })

const loadSaveRecords = (database: DatabaseService, saveId: string) =>
  database
    .raw<RecordRow>(
      'AgentIo.loadSaveRecords',
      `SELECT ${RECORD_COLUMNS}
       FROM score_records
       WHERE save_id = $1 AND deleted_at IS NULL
       ORDER BY achievement DESC, sheet_id ASC`,
      [saveId],
    )
    .pipe(Effect.map(({ rows }) => rows.map(parseRecordRow)))

function toRatingEntriesFromRecords(records: readonly RecordState[], songCatalog: SongCatalog): RatingEntry[] {
  const entries: RatingEntry[] = []
  for (const record of records) {
    const sheet = songCatalog.getById(record.sheetId)
    if (!sheet) continue
    const entry = toRatingEntry(
      {
        sheetId: record.sheetId,
        identity: sheet.identity,
        achievementRate: record.achievement / 10_000,
        comboFlag: record.comboFlag,
        syncFlag: record.syncFlag,
        source: record.best50Bucket ? { provider: 'diving-fish', best50Bucket: record.best50Bucket } : undefined,
      },
      songCatalog,
    )
    if (entry) entries.push(entry)
  }
  return entries
}

function toCollapsedRecordMap(
  records: readonly RecordState[],
  songCatalog: SongCatalog,
): ReadonlyMap<string, CollapsedPlay> {
  const map = new Map<string, CollapsedPlay>()
  for (const record of records) {
    const sheet = songCatalog.getById(record.sheetId)
    if (!sheet) continue
    map.set(
      record.sheetId,
      collapsePlays(
        [
          {
            achievementRate: record.achievement / 10_000,
            comboFlag: record.comboFlag,
            syncFlag: record.syncFlag,
            dxScore: record.dxScore,
            best50Bucket: record.best50Bucket,
          },
        ],
        sheet.internalLevelValue,
      ),
    )
  }
  return map
}

function formatRecordItem(
  state: RecordState,
  songCatalog: SongCatalog,
  b50Buckets: ReadonlyMap<string, 'b15' | 'b35'>,
) {
  const sheet = songCatalog.getById(state.sheetId)
  return {
    sheetId: state.sheetId,
    songId: sheet?.songId ?? null,
    title: sheet?.title ?? null,
    type: sheet?.type ?? null,
    difficulty: sheet?.difficulty ?? null,
    level: sheet?.level ?? null,
    internalLevel: sheet?.internalLevelValue ?? null,
    version: sheet?.version ?? null,
    achievement: state.achievement,
    achievementRate: state.achievement / 10_000,
    comboFlag: state.comboFlag,
    syncFlag: state.syncFlag,
    dxScore: state.dxScore,
    best50Bucket: b50Buckets.get(state.sheetId) ?? null,
    verification: state.provenance.verification,
    source: state.provenance.source,
    entryMethod: state.provenance.entryMethod,
    revision: state.revision,
    valueChangedAt: state.valueChangedAt.toISOString(),
  }
}

export const listMySaves = (agent: AuthenticatedAgent) =>
  Effect.gen(function* () {
    yield* requireAgentScope(agent.principal, 'scores:read')
    const database = yield* Database
    const saves = yield* listAgentSaves(database, agent.principal)
    return { saves }
  })

export const getMyBest50 = (
  agent: AuthenticatedAgent,
  input: { readonly saveId?: string; readonly region?: Region } = {},
) =>
  Effect.gen(function* () {
    yield* requireAgentScope(agent.principal, 'scores:read')
    const database = yield* Database
    const { save } = yield* resolveAgentSave(database, agent.principal, input)
    const region = resolveEvaluationRegion(save, input.region)
    const version = resolveSaveVersion(save, region)
    const { songCatalog } = yield* loadCatalogs(version, region)
    const records = yield* loadSaveRecords(database, save.id)
    const bySheetId = new Map(records.map((r) => [r.sheetId, r]))
    const best50 = calculateBest50({
      catalog: songCatalog,
      version,
      region,
      entries: toRatingEntriesFromRecords(records, songCatalog),
    })

    const mapEntry = (entry: (typeof best50.b15)[number]) => {
      const stored = bySheetId.get(entry.entry.sheetId)
      return {
        sheetId: entry.sheet.id,
        songId: entry.sheet.songId,
        title: entry.sheet.title,
        type: entry.sheet.type,
        difficulty: entry.sheet.difficulty,
        level: entry.sheet.level,
        internalLevel: entry.sheet.internalLevelValue,
        version: entry.sheet.version,
        achievement: stored?.achievement ?? Math.round(entry.entry.achievementRate * 10_000),
        achievementRate: entry.entry.achievementRate,
        comboFlag: entry.entry.comboFlag ?? null,
        syncFlag: entry.entry.syncFlag ?? null,
        dxScore: stored?.dxScore ?? null,
        rank: entry.rating.rank,
        rating: entry.rating.ratingAwardValue,
        verification: stored?.provenance.verification ?? ('client_reported' as const),
        source: stored?.provenance.source ?? 'dxrating',
      }
    }

    return {
      saveId: save.id,
      region,
      version,
      rating: best50.statistics.b50Sum,
      b15Sum: best50.statistics.b15Sum,
      b35Sum: best50.statistics.b35Sum,
      b50Sum: best50.statistics.b50Sum,
      b15Floor: best50.b15.length < 15 ? 0 : best50.statistics.b15Min,
      b35Floor: best50.b35.length < 35 ? 0 : best50.statistics.b35Min,
      b15Count: best50.b15.length,
      b35Count: best50.b35.length,
      b15: best50.b15.map(mapEntry),
      b35: best50.b35.map(mapEntry),
    }
  })

function matchesQuery(mcpCatalog: McpCatalog, songId: string, needleKey: string, needleRaw: string): boolean {
  const entry = mcpCatalog.songsById.get(songId)
  if (!entry) return false
  if (entry.song.title.toLowerCase().includes(needleRaw)) return true
  if (entry.song.artist.toLowerCase().includes(needleRaw)) return true
  if (entry.song.reading?.toLowerCase().includes(needleRaw)) return true
  return needleKey.length > 0 && entry.names.some((n) => n.key.includes(needleKey))
}

export interface ListMyRecordsInput {
  readonly saveId?: string
  readonly region?: Region
  readonly query?: string
  readonly songId?: string
  readonly sheetId?: string
  readonly difficulty?: string
  readonly type?: 'dx' | 'std' | 'utage' | 'utage2p'
  readonly minInternalLevel?: number
  readonly maxInternalLevel?: number
  readonly version?: string
  readonly plate?: string
  readonly verification?: 'verified' | 'client_reported' | 'user_edited'
  readonly source?: string
  readonly limit?: number
  readonly offset?: number
}

export const listMyRecords = (agent: AuthenticatedAgent, input: ListMyRecordsInput = {}) =>
  Effect.gen(function* () {
    yield* requireAgentScope(agent.principal, 'scores:read')
    const database = yield* Database
    const { save } = yield* resolveAgentSave(database, agent.principal, input)
    const region = resolveEvaluationRegion(save, input.region)
    const version = resolveSaveVersion(save, region)
    const { mcpCatalog, songCatalog } = yield* loadCatalogs(version, region)
    const records = yield* loadSaveRecords(database, save.id)

    const best50 = calculateBest50({
      catalog: songCatalog,
      version,
      region,
      entries: toRatingEntriesFromRecords(records, songCatalog),
    })
    const b50Buckets = new Map<string, 'b15' | 'b35'>()
    for (const entry of best50.b15) b50Buckets.set(entry.entry.sheetId, 'b15')
    for (const entry of best50.b35) b50Buckets.set(entry.entry.sheetId, 'b35')

    let plateSheetIds: Set<string> | null = null
    if (input.plate) {
      const plateRegion = toPlateRegion(region)
      const plateDef = listPlates(plateRegion).find((p) => p.id === input.plate)
      if (!plateDef) {
        return yield* new AgentToolError({
          code: 'not_found',
          status: 404,
          message: `Unknown plate '${input.plate}' for region '${plateRegion}'.`,
        })
      }
      const charts = getPlateCharts(songCatalog.songs as readonly Song[], plateDef.group, plateRegion)
      plateSheetIds = new Set(charts.flatMap((c) => c.requiredSheets.map((s) => s.id)))
    }

    const needleRaw = input.query?.trim().toLowerCase() ?? ''
    const needleKey = input.query ? searchKey(input.query) : ''
    const normalizedDiff = input.difficulty?.trim().toLowerCase()
    const normalizedVersion = input.version?.trim().toLowerCase()

    const filtered = records.filter((record) => {
      if (input.sheetId && record.sheetId !== input.sheetId) return false
      if (input.verification && record.provenance.verification !== input.verification) return false
      if (input.source && record.provenance.source !== input.source) return false
      if (plateSheetIds && !plateSheetIds.has(record.sheetId)) return false

      const sheet = songCatalog.getById(record.sheetId)
      if (input.songId && sheet?.songId !== input.songId) return false
      if (normalizedDiff && sheet?.difficulty.toLowerCase() !== normalizedDiff) return false
      if (input.type && sheet?.type !== input.type) return false
      if (input.minInternalLevel !== undefined && (sheet?.internalLevelValue ?? -1) < input.minInternalLevel) {
        return false
      }
      if (input.maxInternalLevel !== undefined && (sheet?.internalLevelValue ?? 99) > input.maxInternalLevel) {
        return false
      }
      if (normalizedVersion && sheet?.version.toLowerCase() !== normalizedVersion) {
        return false
      }
      if (input.query) {
        if (!sheet || !matchesQuery(mcpCatalog, sheet.songId, needleKey, needleRaw)) return false
      }
      return true
    })

    const limit = Math.min(Math.max(input.limit ?? DEFAULT_RECORDS_LIMIT, 1), MAX_RECORDS_LIMIT)
    const offset = Math.max(input.offset ?? 0, 0)
    const page = filtered.slice(offset, offset + limit)

    return {
      saveId: save.id,
      region,
      total: filtered.length,
      limit,
      offset,
      hasMore: offset + page.length < filtered.length,
      records: page.map((r) => formatRecordItem(r, songCatalog, b50Buckets)),
    }
  })

export const getMyPlateProgress = (
  agent: AuthenticatedAgent,
  input: { readonly saveId?: string; readonly region?: Region; readonly plate?: string } = {},
) =>
  Effect.gen(function* () {
    yield* requireAgentScope(agent.principal, 'scores:read')
    const database = yield* Database
    const { save } = yield* resolveAgentSave(database, agent.principal, input)
    const evalRegion = resolveEvaluationRegion(save, input.region)
    const plateRegion = toPlateRegion(evalRegion)
    const version = resolveSaveVersion(save, evalRegion)
    const { songCatalog } = yield* loadCatalogs(version, evalRegion)
    const records = yield* loadSaveRecords(database, save.id)

    const plateRecords = toCollapsedRecordMap(records, songCatalog)

    const defs = listPlates(plateRegion)
    const songs = songCatalog.songs as readonly Song[]

    const summarize = (def: (typeof defs)[number], progress: ReturnType<typeof evaluatePlate>) => ({
      id: def.id,
      nameJa: `${def.group.ja}${PLATE_KIND_LABELS[def.kind].ja}`,
      nameZh: `${def.group.zh}${PLATE_KIND_LABELS[def.kind].zh}`,
      kind: def.kind,
      completedCharts: progress.completedCharts,
      totalCharts: progress.totalCharts,
      completedSheets: progress.completedSheets,
      totalSheets: progress.totalSheets,
      complete: progress.totalCharts > 0 && progress.completedCharts === progress.totalCharts,
    })

    if (input.plate) {
      const targetDef = defs.find((d) => d.id === input.plate)
      if (!targetDef) {
        return yield* new AgentToolError({
          code: 'not_found',
          status: 404,
          message: `Unknown plate '${input.plate}' for region '${plateRegion}'.`,
        })
      }
      const progress = evaluatePlate({ songs, plate: targetDef, region: plateRegion, records: plateRecords })
      const summary = summarize(targetDef, progress)
      const remainingSheets = progress.charts.flatMap((chart) =>
        chart.sheets
          .filter((s) => !s.met)
          .map((s) => ({
            sheetId: s.sheet.id,
            songId: chart.chart.song.id,
            title: chart.chart.song.title,
            type: s.sheet.type,
            difficulty: s.sheet.difficulty,
            level: s.sheet.level,
            currentAchievement: s.record ? s.record.achievementRate : null,
            comboFlag: s.record?.comboFlag ?? null,
            syncFlag: s.record?.syncFlag ?? null,
          })),
      )
      return {
        saveId: save.id,
        region: plateRegion,
        plates: [summary],
        detail: {
          ...summary,
          remainingCount: remainingSheets.length,
          remainingSheets,
        },
      }
    }

    const plates = defs.map((def) => {
      const progress = evaluatePlate({ songs, plate: def, region: plateRegion, records: plateRecords })
      return summarize(def, progress)
    })

    return {
      saveId: save.id,
      region: plateRegion,
      plates,
      detail: null,
    }
  })

export const getMyRecommendations = (
  agent: AuthenticatedAgent,
  input: {
    readonly saveId?: string
    readonly region?: Region
    readonly targetRating?: number
    readonly limit?: number
  } = {},
) =>
  Effect.gen(function* () {
    yield* requireAgentScope(agent.principal, 'scores:read')
    const database = yield* Database
    const { save } = yield* resolveAgentSave(database, agent.principal, input)
    const region = resolveEvaluationRegion(save, input.region)
    const version = resolveSaveVersion(save, region)
    const { songCatalog } = yield* loadCatalogs(version, region)
    const records = yield* loadSaveRecords(database, save.id)

    const best50 = calculateBest50({
      catalog: songCatalog,
      version,
      region,
      entries: toRatingEntriesFromRecords(records, songCatalog),
    })
    const collapsed = toCollapsedRecordMap(records, songCatalog)
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_RECOMMENDATIONS_LIMIT, 1), 100)
    const recommendations = recommendRatingRaises({
      sheets: songCatalog.sheets,
      best50,
      records: collapsed,
      version,
      region,
      limit,
    })

    const currentRating = best50.statistics.b50Sum
    const targetRating = input.targetRating ?? null
    const ratingGap = targetRating !== null ? Math.max(0, targetRating - currentRating) : null

    return {
      saveId: save.id,
      region,
      version,
      currentRating,
      targetRating,
      ratingGap,
      b15Floor: best50.b15.length < 15 ? 0 : best50.statistics.b15Min,
      b35Floor: best50.b35.length < 35 ? 0 : best50.statistics.b35Min,
      recommendations: recommendations.map((rec) => ({
        sheetId: rec.sheet.id,
        songId: rec.sheet.songId,
        title: rec.sheet.title,
        type: rec.sheet.type,
        difficulty: rec.sheet.difficulty,
        level: rec.sheet.level,
        internalLevel: rec.sheet.internalLevelValue,
        bucket: rec.bucket,
        currentAchievement: rec.currentAchievement,
        currentRating: rec.currentRating,
        targetAchievement: rec.targetAchievement,
        targetRating: rec.targetRating,
        gain: rec.gain,
      })),
    }
  })

export const listMyRatingSnapshots = (
  agent: AuthenticatedAgent,
  input: { readonly saveId?: string; readonly region?: Region; readonly limit?: number } = {},
) =>
  Effect.gen(function* () {
    yield* requireAgentScope(agent.principal, 'scores:read')
    const database = yield* Database
    const { save } = yield* resolveAgentSave(database, agent.principal, input)
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_SNAPSHOTS_LIMIT, 1), 100)
    const snapshots = yield* listSnapshots(database, agent.principal.userId, save.id, limit).pipe(
      Effect.catchTag('CloudSaveNotFound', () =>
        Effect.fail(new AgentSaveError({ code: 'save_not_found', message: `Save ${save.id} was not found.` })),
      ),
    )
    return { saveId: save.id, snapshots }
  })

function computeTypeBreakdown(
  row: PlaylogJudgementRow,
  noteType: 'tap' | 'hold' | 'slide' | 'touch' | 'break',
  totalBase: number,
  breakCount: number,
) {
  const total = playlogRowTotal(row)
  const dxScoreLost = row.perfect + row.great * 2 + (row.good + row.miss) * 3
  let minPct = 0
  let maxPct = 0
  let isExact = true
  if (totalBase > 0) {
    if (noteType === 'break') {
      if (breakCount > 0) {
        // 5-column playlogs merge BREAK 2000/1500/1250 greats and 75%/50% perfects, so report a range when grouped.
        const minBaseLoss = (row.great * 0.2 + row.good * 0.6 + row.miss) * NOTE_BASE_SCORE.break
        const maxBaseLoss = (row.great * 0.5 + row.good * 0.6 + row.miss) * NOTE_BASE_SCORE.break
        const minBonusLoss = (row.perfect * 0.25 + row.great * 0.6 + row.good * 0.7 + row.miss) / breakCount
        const maxBonusLoss = (row.perfect * 0.5 + row.great * 0.6 + row.good * 0.7 + row.miss) / breakCount
        minPct = Number(((minBaseLoss / totalBase) * 100 + minBonusLoss).toFixed(4))
        maxPct = Number(((maxBaseLoss / totalBase) * 100 + maxBonusLoss).toFixed(4))
        isExact = row.perfect === 0 && row.great === 0
      }
    } else {
      const baseLoss = (row.great * 0.2 + row.good * 0.5 + row.miss) * NOTE_BASE_SCORE[noteType]
      const exact = Number(((baseLoss / totalBase) * 100).toFixed(4))
      minPct = exact
      maxPct = exact
    }
  }
  return {
    total,
    judgements: row,
    dxScoreLost,
    achievementLossPct: isExact ? minPct : null,
    achievementLossPctRange: { min: minPct, max: maxPct },
  }
}

function buildPlaylogBreakdown(detail: PlaylogDetail, achievementInt: number) {
  const j = detail.judgements
  const totalNotes = playlogTotalNotes(j)
  const tapCount = playlogRowTotal(j.tap)
  const holdCount = playlogRowTotal(j.hold)
  const slideCount = playlogRowTotal(j.slide)
  const touchCount = j.touch ? playlogRowTotal(j.touch) : 0
  const breakCount = playlogRowTotal(j.break)
  const totalBase =
    tapCount * NOTE_BASE_SCORE.tap +
    holdCount * NOTE_BASE_SCORE.hold +
    slideCount * NOTE_BASE_SCORE.slide +
    touchCount * NOTE_BASE_SCORE.touch +
    breakCount * NOTE_BASE_SCORE.break

  const tap = computeTypeBreakdown(j.tap, 'tap', totalBase, breakCount)
  const hold = computeTypeBreakdown(j.hold, 'hold', totalBase, breakCount)
  const slide = computeTypeBreakdown(j.slide, 'slide', totalBase, breakCount)
  const touch = j.touch ? computeTypeBreakdown(j.touch, 'touch', totalBase, breakCount) : null
  const brk = computeTypeBreakdown(j.break, 'break', totalBase, breakCount)

  const dxScoreLost =
    tap.dxScoreLost + hold.dxScoreLost + slide.dxScoreLost + (touch?.dxScoreLost ?? 0) + brk.dxScoreLost
  const maxAchievementPct = breakCount > 0 ? 101 : 100
  const achievementLossPct =
    totalBase > 0 ? Math.max(0, Number((maxAchievementPct - achievementInt / 10_000).toFixed(4))) : 0

  return {
    totalNotes,
    achievementLossPct,
    dxScoreLost,
    byType: { tap, hold, slide, touch, break: brk },
  }
}

export const listMyPlaylogs = (
  agent: AuthenticatedAgent,
  input: {
    readonly saveId?: string
    readonly region?: Region
    readonly sheetId?: string
    readonly limit?: number
  } = {},
) =>
  Effect.gen(function* () {
    yield* requireAgentScope(agent.principal, 'scores:read')
    const database = yield* Database
    const { save } = yield* resolveAgentSave(database, agent.principal, input)
    const region = resolveEvaluationRegion(save, input.region)
    const version = resolveSaveVersion(save, region)
    const { songCatalog } = yield* loadCatalogs(version, region)
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_PLAYLOGS_LIMIT, 1), 100)

    const { rows } = input.sheetId
      ? yield* database.raw<PlaylogRow>(
          'AgentIo.listPlaylogsBySheet',
          `SELECT ${PLAYLOG_COLUMNS}
           FROM score_playlogs
           WHERE save_id = $1 AND sheet_id = $2
           ORDER BY played_at DESC, id DESC
           LIMIT $3`,
          [save.id, input.sheetId, limit],
        )
      : yield* database.raw<PlaylogRow>(
          'AgentIo.listPlaylogs',
          `SELECT ${PLAYLOG_COLUMNS}
           FROM score_playlogs
           WHERE save_id = $1
           ORDER BY played_at DESC, id DESC
           LIMIT $2`,
          [save.id, limit],
        )

    const playlogs = rows.map((row) => {
      const sheet = songCatalog.getById(row.sheet_id)
      const toleranceCounts = toToleranceNoteCounts(sheet?.noteCounts)
      const noteTotal =
        sheet?.noteCounts.total ??
        (toleranceCounts
          ? toleranceCounts.tap +
            toleranceCounts.hold +
            toleranceCounts.slide +
            toleranceCounts.touch +
            toleranceCounts.break
          : null)
      const maxDxScore = noteTotal && noteTotal > 0 ? noteTotal * 3 : null
      const dxScorePercent =
        row.dx_score !== null && maxDxScore !== null ? Number(((row.dx_score / maxDxScore) * 100).toFixed(2)) : null

      const sanitizedDetail = sanitizePlaylogDetailForSheet(
        row.playlog_detail,
        sheet
          ? {
              type: sheet.type,
              isTypeUtage: sheet.isTypeUtage,
              noteCounts: sheet.noteCounts,
            }
          : null,
        row.dx_score,
      )

      const fastCount = row.fast_count ?? sanitizedDetail?.fast ?? null
      const lateCount = row.late_count ?? sanitizedDetail?.late ?? null
      const fastLateRatio =
        fastCount !== null && lateCount !== null
          ? {
              fast: fastCount,
              late: lateCount,
              total: fastCount + lateCount,
              fastRatio: fastCount + lateCount > 0 ? Number((fastCount / (fastCount + lateCount)).toFixed(4)) : null,
              lateRatio: fastCount + lateCount > 0 ? Number((lateCount / (fastCount + lateCount)).toFixed(4)) : null,
            }
          : null

      return {
        id: Number(row.id),
        sheetId: row.sheet_id,
        songId: sheet?.songId ?? null,
        title: sheet?.title ?? null,
        type: sheet?.type ?? null,
        difficulty: sheet?.difficulty ?? null,
        level: sheet?.level ?? null,
        internalLevel: sheet?.internalLevelValue ?? null,
        playedAt: row.played_at.toISOString(),
        track: row.track,
        placeName: row.place_name,
        region: (row.region as Region | null) ?? null,
        achievement: row.achievement,
        achievementRate: row.achievement / 10_000,
        dxScore: row.dx_score,
        maxDxScore,
        dxScorePercent,
        comboFlag: (row.combo_flag as RecordDTO['comboFlag']) ?? null,
        syncFlag: (row.sync_flag as RecordDTO['syncFlag']) ?? null,
        fastCount,
        lateCount,
        fastLateRatio,
        playlogDetail: sanitizedDetail,
        breakdown: sanitizedDetail ? buildPlaylogBreakdown(sanitizedDetail, row.achievement) : null,
        verification: row.verification as RecordDTO['provenance']['verification'],
        source: row.source,
      }
    })

    return { saveId: save.id, playlogs }
  })

const verifyProviderConnected = <E, R>(label: string, check: Effect.Effect<{ readonly connected: boolean }, E, R>) =>
  Effect.gen(function* () {
    const status = yield* check.pipe(
      Effect.mapError(
        () =>
          new AgentToolError({
            code: 'provider_not_connected',
            status: 409,
            message: `${label} account status could not be verified. Connect ${label} in DXRating account settings.`,
          }),
      ),
    )
    if (!status.connected) {
      return yield* new AgentToolError({
        code: 'provider_not_connected',
        status: 409,
        message: `${label} account is not connected. Connect ${label} in DXRating account settings first.`,
      })
    }
  })

const prepareAgentImport = (
  agent: AuthenticatedAgent,
  provider: AgentImportProvider,
  save: SaveDTO,
  requestedRegion?: Region,
) => {
  switch (provider) {
    case 'lxns':
      return withViewer(agent.viewer, (named, proof) =>
        Effect.as(verifyProviderConnected('LXNS', getLxnsConnectionStatus(named, proof)), {
          source: 'lxns' as const,
          fetch: withViewer(agent.viewer, (innerNamed, innerProof) => fetchLxnsImport(innerNamed, innerProof)),
        }),
      )
    case 'maishift': {
      const effective = requestedRegion ?? save.region
      if (effective !== 'jp' && effective !== 'intl') {
        return Effect.fail(
          new AgentToolError({
            code: 'invalid_input',
            status: 400,
            message: "maishift import requires region 'jp' or 'intl' (on the save or via input.region).",
          }),
        )
      }
      const maishiftRegion = effective
      return withViewer(agent.viewer, (named, proof) =>
        Effect.as(verifyProviderConnected('maishift', getMaishiftConnectionStatus(named, proof)), {
          source: maishiftRegion === 'jp' ? ('maishift-jp' as const) : ('maishift-intl' as const),
          fetch: withViewer(agent.viewer, (innerNamed, innerProof) =>
            fetchMaishiftOauthImport(innerNamed, innerProof, maishiftRegion),
          ),
        }),
      )
    }
    case 'diving-fish':
      return withViewer(agent.viewer, (named, proof) =>
        Effect.as(verifyProviderConnected('Diving-Fish', getDivingFishConnectionStatus(named, proof)), {
          source: 'diving-fish' as const,
          fetch: withViewer(agent.viewer, (innerNamed, innerProof) =>
            fetchDivingFishOauthImport(innerNamed, innerProof),
          ),
        }),
      )
    case 'kamaitachi':
      return withViewer(agent.viewer, (named, proof) =>
        Effect.as(verifyProviderConnected('Kamaitachi', getKamaitachiConnectionStatus(named, proof)), {
          source: 'kamaitachi' as const,
          fetch: withViewer(agent.viewer, (innerNamed, innerProof) =>
            fetchKamaitachiOauthImport(innerNamed, innerProof),
          ),
        }),
      )
  }
}

function mapCloudSaveErrorToAgentToolError(error: unknown): AgentToolError {
  if (error instanceof CloudSaveNotFound) {
    return new AgentToolError({ code: 'not_found', status: 404, message: 'Cloud save not found.' })
  }
  if (error instanceof CloudSaveBusy) {
    return new AgentToolError({
      code: 'import_busy',
      status: 429,
      retryAfterSeconds: 1,
      message: 'Save is currently busy; retry in 1 second.',
    })
  }
  if (error instanceof ImportInProgress) {
    return new AgentToolError({
      code: 'import_busy',
      status: 409,
      message: `An import (${error.jobId}) is already running for this save.`,
    })
  }
  if (error instanceof CloudSaveBadRequest) {
    return new AgentToolError({ code: 'invalid_input', status: 400, message: error.message })
  }
  return new AgentToolError({ code: 'internal', status: 500, message: 'Server import failed.' })
}

export const triggerMyImport = (
  agent: AuthenticatedAgent,
  input: { readonly saveId?: string; readonly provider: AgentImportProvider; readonly region?: Region },
) =>
  Effect.gen(function* () {
    yield* requireAgentScope(agent.principal, 'imports:trigger')
    const featureFlags = yield* FeatureFlags
    const serverImportsEnabled = yield* featureFlags.isEnabled('server_imports', agent.principal.userId)
    if (!serverImportsEnabled) {
      return yield* new AgentToolError({
        code: 'feature_disabled',
        status: 403,
        message: 'Server-side imports are disabled for this account.',
      })
    }

    const database = yield* Database
    const { save } = yield* resolveAgentSave(database, agent.principal, {
      saveId: input.saveId,
      region: input.region,
    })

    const prepared = yield* prepareAgentImport(agent, input.provider, save, input.region)

    const idempotencyKey = `agent:${agent.principal.id}:${randomUUID()}`

    return yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Effect.acquireRelease(
          Effect.gen(function* () {
            const release = serverImportConcurrency.tryAcquire(agent.principal.userId)
            if (!release) {
              return yield* new AgentToolError({
                code: 'import_busy',
                status: 429,
                retryAfterSeconds: 1,
                message: 'Another server import is already in flight for this account.',
              })
            }
            return release
          }),
          (release) => Effect.sync(release),
        )

        const takenAt = yield* Clock.currentTimeMillis
        const retryAfter = cloudSaveRateLimits.serverImports.take(agent.principal.userId, 1, takenAt)
        if (retryAfter > 0) {
          return yield* new AgentToolError({
            code: 'import_rate_limited',
            status: 429,
            retryAfterSeconds: retryAfter,
            message: `Import rate limit exceeded. Retry in ${retryAfter} seconds.`,
          })
        }

        const refund = () => cloudSaveRateLimits.serverImports.refund(agent.principal.userId, 1, takenAt)

        const started = yield* acquireServerImport(database, {
          userId: agent.principal.userId,
          saveId: save.id,
          source: prepared.source,
          trigger: 'auto',
          idempotencyKey,
        }).pipe(
          Effect.catch((err) => {
            refund()
            return Effect.fail(mapCloudSaveErrorToAgentToolError(err))
          }),
        )

        if (started.replayed) {
          refund()
          const outcome = replayOutcome(started)
          return { saveId: save.id, ...outcome }
        }

        const outcome = yield* runServerImport(database, started, prepared.fetch, {
          timeout: AGENT_IMPORT_TIMEOUT,
        }).pipe(Effect.mapError(mapCloudSaveErrorToAgentToolError))

        return { saveId: save.id, job: outcome.job, revision: outcome.revision }
      }),
    )
  })

export interface RecordMyScoreInput {
  readonly saveId?: string
  readonly region?: Region
  readonly sheetId: string
  readonly achievement: number
  readonly dxScore?: number | null
  readonly comboFlag?: 'fc' | 'fcp' | 'ap' | 'app' | null
  readonly syncFlag?: 'fs' | 'fsp' | 'fsd' | 'fsdp' | 'sync' | null
  readonly entryMethod?: ManualEntryMethod
  readonly baseRevision?: number
  readonly overrideVerified?: boolean
}

export const recordMyScore = (agent: AuthenticatedAgent, input: RecordMyScoreInput) =>
  Effect.gen(function* () {
    yield* requireAgentScope(agent.principal, 'scores:write')
    const database = yield* Database
    const { save } = yield* resolveAgentSave(database, agent.principal, {
      saveId: input.saveId,
      region: input.region,
    })

    const region = resolveEvaluationRegion(save, input.region)
    const version = resolveSaveVersion(save, region)
    const { songCatalog } = yield* loadCatalogs(version, region)
    const sheet = songCatalog.getById(input.sheetId)
    if (!sheet) {
      return yield* new AgentToolError({
        code: 'sheet_not_found',
        status: 404,
        message: `Unknown sheetId '${input.sheetId}'.`,
      })
    }

    const comboFlag = input.comboFlag ?? null
    const syncFlag = input.syncFlag ?? null
    const dxScore = input.dxScore ?? null
    const validationProvider = region === 'jp' ? 'maimai-net-jp' : region === 'intl' ? 'maimai-net-intl' : 'manual'
    const violations = validateScore(
      {
        achievement: input.achievement,
        comboFlag,
        syncFlag,
        dxScore,
      },
      scoreValidationChartOf(songCatalog, sheet, { provider: validationProvider }),
    )
    if (violations.length > 0) {
      const details = violations.map((rule) => `${rule}: ${SCORE_VALIDATION_RULE_DESCRIPTIONS[rule]}`).join('; ')
      return yield* new AgentToolError({
        code: 'invalid_input',
        status: 422,
        message: `Impossible score rejected (${details}).`,
        data: { rules: violations },
      })
    }

    const entryMethod: ManualEntryMethod = input.entryMethod ?? 'typed'

    return yield* saveTransaction(database, () =>
      Effect.gen(function* () {
        const locked = yield* lockSave(database, agent.principal.userId, save.id).pipe(
          Effect.mapError((err) =>
            err instanceof CloudSaveNotFound || err instanceof CloudSaveBusy
              ? mapCloudSaveErrorToAgentToolError(err)
              : err,
          ),
        )
        const writer = new RecordWriter(database, locked)
        yield* writer.load([input.sheetId])
        yield* writer.loadStoredCount()

        const before = writer.get(input.sheetId)
        const existing = before === null ? null : toExistingRecord(before)
        const isLiveVerified =
          existing !== null && existing.deletedAt === null && existing.provenance.verification === 'verified'
        const canReadScore = agent.principal.scopes.has('scores:read')
        const conflictData = (currentRevision: number) => ({
          sheetId: input.sheetId,
          currentRevision,
          ...(canReadScore && before ? { currentRecord: toRecordDTO(before) } : {}),
        })

        if (isLiveVerified && input.overrideVerified === true) {
          if (input.baseRevision === undefined || input.baseRevision !== existing.revision) {
            return yield* new AgentToolError({
              code: 'verified_conflict',
              status: 409,
              message: `Override requires matching baseRevision (current record revision is ${existing.revision}).`,
              data: conflictData(existing.revision),
            })
          }
        }

        // Without explicit overrideVerified + matching baseRevision, verified records use baseline 0 so
        // decideManualMutation never silently downgrades an imported score.
        const effectiveBaseline =
          isLiveVerified && input.overrideVerified !== true ? 0 : (input.baseRevision ?? existing?.revision ?? 0)

        const decision = decideManualMutation(existing, {
          op: 'set',
          basedOnRevision: effectiveBaseline,
          value: {
            achievement: input.achievement,
            comboFlag,
            syncFlag,
            dxScore,
          },
          entryMethod,
        })

        if (decision.status === 'rejected') {
          return yield* new AgentToolError({
            code: 'invalid_input',
            status: 422,
            message: `Score mutation rejected: ${decision.reason ?? 'invalid'}.`,
          })
        }

        if (decision.status === 'superseded') {
          return yield* new AgentToolError({
            code: 'verified_conflict',
            status: 409,
            message: `Sheet ${input.sheetId} has a higher/equal verified record (revision ${existing?.revision ?? 0}). Pass overrideVerified=true with baseRevision=${existing?.revision ?? 0} to overwrite it.`,
            data: conflictData(existing?.revision ?? 0),
          })
        }

        if (decision.status === 'noop') {
          const requestedDxScore = input.dxScore
          const dxScoreChanged =
            existing !== null && requestedDxScore !== undefined && requestedDxScore !== existing.dxScore
          if (!dxScoreChanged) {
            const best50 = new Map<string, 'b15' | 'b35'>()
            return {
              saveId: locked.id,
              revision: locked.revision,
              status: 'noop' as const,
              record: formatRecordItem(before!, songCatalog, best50),
            }
          }

          if (isLiveVerified && input.overrideVerified !== true) {
            return yield* new AgentToolError({
              code: 'verified_conflict',
              status: 409,
              message: `Sheet ${input.sheetId} has a higher/equal verified record (revision ${existing.revision}). Pass overrideVerified=true with baseRevision=${existing.revision} to overwrite it.`,
              data: conflictData(existing.revision),
            })
          }

          const { verification, editedFromJobId } = manualVerification(existing)
          const state = writer.apply(input.sheetId, {
            before,
            next: {
              achievement: existing.achievement,
              comboFlag: existing.comboFlag,
              syncFlag: existing.syncFlag,
              dxScore: requestedDxScore,
              best50Bucket: null,
              providerRecordId: null,
              provenance: {
                source: 'manual',
                claimedSource: null,
                fetchedBy: 'client',
                verification,
                entryMethod,
                sourceAccountId: null,
                importJobId: null,
                rawPayloadSha256: null,
                fetchedAt: null,
                editedFromJobId,
              },
              deleted: false,
            },
            bumpRevision: true,
            valueChanged: true,
            liveDelta: 0,
            eventKind: 'manual_set',
            clientMutationId: null,
            clientEditedAt: null,
          })

          yield* writer.finish()

          const best50 = new Map<string, 'b15' | 'b35'>()
          return {
            saveId: locked.id,
            revision: locked.revision,
            status: 'applied' as const,
            record: formatRecordItem(state, songCatalog, best50),
          }
        }

        if (before === null && writer.remainingCapacity() === 0) {
          return yield* new AgentToolError({
            code: 'capacity_exceeded',
            status: 422,
            message: 'Cloud save record capacity limit reached.',
          })
        }

        const state = writer.apply(input.sheetId, {
          before,
          next: {
            ...decision.next!,
            dxScore: input.dxScore ?? null,
          },
          bumpRevision: decision.bumpRevision,
          valueChanged: decision.valueChanged,
          liveDelta: decision.liveDelta,
          eventKind: decision.eventKind,
          clientMutationId: null,
          clientEditedAt: null,
        })

        yield* writer.finish()

        const best50 = new Map<string, 'b15' | 'b35'>()
        return {
          saveId: locked.id,
          revision: locked.revision,
          status: 'applied' as const,
          record: formatRecordItem(state, songCatalog, best50),
        }
      }),
    )
  })