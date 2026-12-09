import {
  ACHIEVEMENT_INT_MAX,
  ACHIEVEMENT_INT_MIN,
  ManualEntryMethodSchema,
  PUBLIC_SHEET_ID_PATTERN,
} from '@gekichumai/maimai-domain'
import { oc as contractBuilder } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { z } from 'zod'

const oc = contractBuilder.errors({})

const ME_TAGS = ['Personal']

export const MeSaveIdSchema = z.string().regex(/^dsav_[\w-]{1,64}$/)
export const MeSheetIdSchema = z.string().regex(PUBLIC_SHEET_ID_PATTERN)
export const MeRegionSchema = z.enum(['jp', 'intl', 'cn', '_generic'])
export const MeComboFlagSchema = z.enum(['fc', 'fcp', 'ap', 'app'])
export const MeSyncFlagSchema = z.enum(['fs', 'fsp', 'fsd', 'fsdp', 'sync'])
export const MeVerificationSchema = z.enum(['verified', 'client_reported', 'user_edited'])

/** Import providers supported by `trigger_my_import` / `POST /me/imports/trigger`. */
export const AGENT_IMPORT_PROVIDERS = ['lxns', 'maishift', 'diving-fish', 'kamaitachi'] as const
export type AgentImportProvider = (typeof AGENT_IMPORT_PROVIDERS)[number]
export const MeImportProviderSchema = z.enum(AGENT_IMPORT_PROVIDERS)

export const MeSnapshotSchema = z.object({
  id: z.number().int().positive(),
  atRevision: z.number().int().nonnegative(),
  b15Sum: z.number().int().nonnegative(),
  b35Sum: z.number().int().nonnegative(),
  b50Sum: z.number().int().nonnegative(),
  recordCount: z.number().int().nonnegative(),
  gameVersion: z.string(),
  detail: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
})

export const MeSaveSchema = z.object({
  id: MeSaveIdSchema,
  name: z.string(),
  region: MeRegionSchema,
  gameVersion: z.string().nullable(),
  clientProfileKey: z.string().nullable(),
  revision: z.number().int().nonnegative(),
  recordCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
  latestSnapshot: MeSnapshotSchema.nullable(),
})

export const MeBest50EntrySchema = z.object({
  sheetId: MeSheetIdSchema,
  songId: z.string(),
  title: z.string(),
  type: z.string(),
  difficulty: z.string(),
  level: z.string(),
  internalLevel: z.number(),
  version: z.string(),
  achievement: z.number().int(),
  achievementRate: z.number(),
  comboFlag: MeComboFlagSchema.nullable(),
  syncFlag: MeSyncFlagSchema.nullable(),
  dxScore: z.number().int().nullable(),
  rank: z.string(),
  rating: z.number().int(),
  verification: MeVerificationSchema,
  source: z.string(),
})

export const MeBest50OutputSchema = z.object({
  saveId: MeSaveIdSchema,
  region: MeRegionSchema,
  version: z.string(),
  rating: z.number().int(),
  b15Sum: z.number().int(),
  b35Sum: z.number().int(),
  b50Sum: z.number().int(),
  b15Floor: z.number().int(),
  b35Floor: z.number().int(),
  b15Count: z.number().int(),
  b35Count: z.number().int(),
  b15: z.array(MeBest50EntrySchema),
  b35: z.array(MeBest50EntrySchema),
})

export const MeRecordItemSchema = z.object({
  sheetId: MeSheetIdSchema,
  songId: z.string().nullable(),
  title: z.string().nullable(),
  type: z.string().nullable(),
  difficulty: z.string().nullable(),
  level: z.string().nullable(),
  internalLevel: z.number().nullable(),
  version: z.string().nullable(),
  achievement: z.number().int(),
  achievementRate: z.number(),
  comboFlag: MeComboFlagSchema.nullable(),
  syncFlag: MeSyncFlagSchema.nullable(),
  dxScore: z.number().int().nullable(),
  best50Bucket: z.enum(['b15', 'b35']).nullable(),
  verification: MeVerificationSchema,
  source: z.string(),
  entryMethod: z.string(),
  revision: z.number().int(),
  valueChangedAt: z.string(),
})

export const MeRecordsListInputSchema = z.object({
  saveId: MeSaveIdSchema.optional(),
  region: MeRegionSchema.optional(),
  query: z.string().trim().min(1).max(200).optional(),
  songId: z.string().trim().min(1).max(64).optional(),
  sheetId: MeSheetIdSchema.optional(),
  difficulty: z.string().trim().min(1).max(40).optional(),
  type: z.enum(['dx', 'std', 'utage', 'utage2p']).optional(),
  minInternalLevel: z.coerce.number().min(0).max(20).optional(),
  maxInternalLevel: z.coerce.number().min(0).max(20).optional(),
  version: z.string().trim().min(1).max(64).optional(),
  plate: z.string().trim().min(1).max(64).optional(),
  verification: MeVerificationSchema.optional(),
  source: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).max(50000).optional(),
})

export const MeRecordsListOutputSchema = z.object({
  saveId: MeSaveIdSchema,
  region: MeRegionSchema,
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  records: z.array(MeRecordItemSchema),
})

export const MePlateSummarySchema = z.object({
  id: z.string(),
  nameJa: z.string(),
  nameZh: z.string(),
  kind: z.enum(['kiwami', 'sho', 'shin', 'maimai', 'hasha']),
  completedCharts: z.number().int().nonnegative(),
  totalCharts: z.number().int().nonnegative(),
  completedSheets: z.number().int().nonnegative(),
  totalSheets: z.number().int().nonnegative(),
  complete: z.boolean(),
})

export const MePlateRemainingSheetSchema = z.object({
  sheetId: MeSheetIdSchema,
  songId: z.string(),
  title: z.string(),
  type: z.string(),
  difficulty: z.string(),
  level: z.string(),
  currentAchievement: z.number().nullable(),
  comboFlag: MeComboFlagSchema.nullable(),
  syncFlag: MeSyncFlagSchema.nullable(),
})

export const MePlateDetailSchema = MePlateSummarySchema.extend({
  remainingCount: z.number().int().nonnegative(),
  remainingSheets: z.array(MePlateRemainingSheetSchema),
})

export const MePlatesOutputSchema = z.object({
  saveId: MeSaveIdSchema,
  region: z.enum(['jp', 'intl', 'cn']),
  plates: z.array(MePlateSummarySchema),
  detail: MePlateDetailSchema.nullable(),
})

export const MeRecommendationItemSchema = z.object({
  sheetId: MeSheetIdSchema,
  songId: z.string(),
  title: z.string(),
  type: z.string(),
  difficulty: z.string(),
  level: z.string(),
  internalLevel: z.number(),
  bucket: z.enum(['b15', 'b35']),
  currentAchievement: z.number().nullable(),
  currentRating: z.number().int(),
  targetAchievement: z.number(),
  targetRating: z.number().int(),
  gain: z.number().int(),
})

export const MeRecommendationsOutputSchema = z.object({
  saveId: MeSaveIdSchema,
  region: MeRegionSchema,
  version: z.string(),
  currentRating: z.number().int(),
  targetRating: z.number().int().nullable(),
  ratingGap: z.number().int().nullable(),
  b15Floor: z.number().int(),
  b35Floor: z.number().int(),
  recommendations: z.array(MeRecommendationItemSchema),
})

export const MePlaylogJudgementRowSchema = z.object({
  criticalPerfect: z.number().int().nonnegative(),
  perfect: z.number().int().nonnegative(),
  great: z.number().int().nonnegative(),
  good: z.number().int().nonnegative(),
  miss: z.number().int().nonnegative(),
})

export const MePlaylogDetailSchema = z.object({
  judgements: z.object({
    tap: MePlaylogJudgementRowSchema,
    hold: MePlaylogJudgementRowSchema,
    slide: MePlaylogJudgementRowSchema,
    touch: MePlaylogJudgementRowSchema.nullable(),
    break: MePlaylogJudgementRowSchema,
  }),
  fast: z.number().int().nonnegative().nullable(),
  late: z.number().int().nonnegative().nullable(),
  maxCombo: z.object({ achieved: z.number().int().nonnegative(), total: z.number().int().positive() }).nullable(),
  maxSync: z.object({ achieved: z.number().int().nonnegative(), total: z.number().int().positive() }).nullable(),
})

export const MePlaylogTypeBreakdownSchema = z.object({
  total: z.number().int().nonnegative(),
  judgements: MePlaylogJudgementRowSchema,
  dxScoreLost: z.number().int().nonnegative(),
  achievementLossPct: z.number().nonnegative().nullable(),
  achievementLossPctRange: z.object({
    min: z.number().nonnegative(),
    max: z.number().nonnegative(),
  }),
})

export const MePlaylogItemSchema = z.object({
  id: z.number().int().positive(),
  sheetId: MeSheetIdSchema,
  songId: z.string().nullable(),
  title: z.string().nullable(),
  type: z.string().nullable(),
  difficulty: z.string().nullable(),
  level: z.string().nullable(),
  internalLevel: z.number().nullable(),
  playedAt: z.string(),
  track: z.number().int().nullable(),
  placeName: z.string().nullable(),
  region: MeRegionSchema.nullable(),
  achievement: z.number().int(),
  achievementRate: z.number(),
  dxScore: z.number().int().nullable(),
  maxDxScore: z.number().int().nullable(),
  dxScorePercent: z.number().nullable(),
  comboFlag: MeComboFlagSchema.nullable(),
  syncFlag: MeSyncFlagSchema.nullable(),
  fastCount: z.number().int().nonnegative().nullable(),
  lateCount: z.number().int().nonnegative().nullable(),
  fastLateRatio: z
    .object({
      fast: z.number().int().nonnegative(),
      late: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      fastRatio: z.number().nullable(),
      lateRatio: z.number().nullable(),
    })
    .nullable(),
  playlogDetail: MePlaylogDetailSchema.nullable(),
  breakdown: z
    .object({
      totalNotes: z.number().int().positive(),
      achievementLossPct: z.number().nonnegative(),
      dxScoreLost: z.number().int().nonnegative(),
      byType: z.object({
        tap: MePlaylogTypeBreakdownSchema,
        hold: MePlaylogTypeBreakdownSchema,
        slide: MePlaylogTypeBreakdownSchema,
        touch: MePlaylogTypeBreakdownSchema.nullable(),
        break: MePlaylogTypeBreakdownSchema,
      }),
    })
    .nullable(),
  verification: MeVerificationSchema,
  source: z.string(),
})

export const MePlaylogsOutputSchema = z.object({
  saveId: MeSaveIdSchema,
  playlogs: z.array(MePlaylogItemSchema),
})

export const MeTriggerImportInputSchema = z.object({
  saveId: MeSaveIdSchema.optional(),
  provider: MeImportProviderSchema,
  region: MeRegionSchema.optional(),
})

export const MeTriggerImportOutputSchema = z.object({
  saveId: MeSaveIdSchema,
  revision: z.number().int().nonnegative(),
  job: z.object({
    id: z.string(),
    source: z.string(),
    status: z.enum(['running', 'succeeded', 'failed']),
    errorCode: z.string().nullable(),
    counts: z.record(z.string(), z.number()),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
  }),
})

export const MeRecordScoreInputSchema = z.object({
  saveId: MeSaveIdSchema.optional(),
  region: MeRegionSchema.optional(),
  sheetId: MeSheetIdSchema,
  achievement: z.number().int().min(ACHIEVEMENT_INT_MIN).max(ACHIEVEMENT_INT_MAX),
  dxScore: z.number().int().min(0).max(100000).nullish(),
  comboFlag: MeComboFlagSchema.nullish(),
  syncFlag: MeSyncFlagSchema.nullish(),
  entryMethod: ManualEntryMethodSchema.optional(),
  baseRevision: z.number().int().nonnegative().optional(),
  overrideVerified: z.boolean().optional(),
})

export const MeRecordScoreOutputSchema = z.object({
  saveId: MeSaveIdSchema,
  revision: z.number().int().nonnegative(),
  status: z.enum(['applied', 'noop']),
  record: MeRecordItemSchema,
})

const SaveSelectInputSchema = z.object({
  saveId: MeSaveIdSchema.optional(),
  region: MeRegionSchema.optional(),
})

export const meContract = {
  saves: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/me/saves',
        summary: 'List cloud saves accessible to the agent token (scope: scores:read)',
        tags: ME_TAGS,
      }),
    )
    .output(z.object({ saves: z.array(MeSaveSchema) })),
  best50: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/me/best50',
        summary: 'Get Best 50 (B15 + B35) rating breakdown for a save (scope: scores:read)',
        tags: ME_TAGS,
      }),
    )
    .input(SaveSelectInputSchema)
    .output(MeBest50OutputSchema),
  records: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/me/records',
        summary: 'List and filter score records in a save (scope: scores:read)',
        tags: ME_TAGS,
      }),
    )
    .input(MeRecordsListInputSchema)
    .output(MeRecordsListOutputSchema),
  plates: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/me/plates',
        summary: 'Get version plate progress for a save (scope: scores:read)',
        tags: ME_TAGS,
      }),
    )
    .input(SaveSelectInputSchema.extend({ plate: z.string().trim().min(1).max(64).optional() }))
    .output(MePlatesOutputSchema),
  recommendations: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/me/recommendations',
        summary: 'Get rating-raise chart recommendations for a save (scope: scores:read)',
        tags: ME_TAGS,
      }),
    )
    .input(
      SaveSelectInputSchema.extend({
        targetRating: z.coerce.number().int().min(0).max(25000).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      }),
    )
    .output(MeRecommendationsOutputSchema),
  snapshots: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/me/snapshots',
        summary: 'List rating snapshots for a save (scope: scores:read)',
        tags: ME_TAGS,
      }),
    )
    .input(
      SaveSelectInputSchema.extend({
        limit: z.coerce.number().int().min(1).max(100).optional(),
      }),
    )
    .output(z.object({ saveId: MeSaveIdSchema, snapshots: z.array(MeSnapshotSchema) })),
  playlogs: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/me/playlogs',
        summary: 'List recent playlogs with 5x5 judgement & DX score breakdowns (scope: scores:read)',
        tags: ME_TAGS,
      }),
    )
    .input(
      SaveSelectInputSchema.extend({
        sheetId: MeSheetIdSchema.optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      }),
    )
    .output(MePlaylogsOutputSchema),
  triggerImport: oc
    .meta(
      openapi({
        method: 'POST',
        path: '/me/imports/trigger',
        summary: 'Trigger a server-side score import from a connected provider (scope: imports:trigger)',
        tags: ME_TAGS,
      }),
    )
    .input(MeTriggerImportInputSchema)
    .output(MeTriggerImportOutputSchema),
  recordScore: oc
    .meta(
      openapi({
        method: 'POST',
        path: '/me/records',
        summary: 'Record or update a single score with verified-baseline protection (scope: scores:write)',
        tags: ME_TAGS,
      }),
    )
    .input(MeRecordScoreInputSchema)
    .output(MeRecordScoreOutputSchema),
}