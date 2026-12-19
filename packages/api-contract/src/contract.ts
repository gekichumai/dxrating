import { oc as contractBuilder } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { z } from 'zod'
import { announcementsContract } from './announcements.ts'
import { appUpdateContract } from './app-update.ts'
import { credentials } from './credentials.ts'
import { SUPPORTED_LOCALES } from './locales.ts'
import { meContract } from './me.ts'

const oc = contractBuilder.errors({})

/**
 * A localized string is an object mapping language codes to translated strings.
 * Keys are the tags of `SUPPORTED_LOCALES` (locales.ts).
 */
export const LocalizedStringSchema = z
  .record(z.string(), z.string())
  .describe(`Localized string. Keys are language codes: ${SUPPORTED_LOCALES.map((tag) => `"${tag}"`).join(', ')}`)

export const MaimaiNetRegionStatusSchema = z.object({
  status: z.enum(['ok', 'maintenance', 'unknown']),
  checkedAt: z.string(),
})
export const MaimaiNetStatusSchema = z.object({ intl: MaimaiNetRegionStatusSchema, jp: MaimaiNetRegionStatusSchema })
export type MaimaiNetStatus = z.infer<typeof MaimaiNetStatusSchema>

export const TagSchema = z.object({
  id: z.number(),
  localized_name: LocalizedStringSchema,
  localized_description: LocalizedStringSchema,
  group_id: z.number().nullable(),
})

export const TagGroupSchema = z.object({
  id: z.number(),
  localized_name: LocalizedStringSchema,
  color: z.string(),
})

export const TagSongSchema = z.object({
  song_id: z.string(),
  sheet_id: z.string().optional(),
  sheet_type: z.string(),
  sheet_difficulty: z.string(),
  tag_id: z.number(),
  score: z.number(),
})

/**
 * Tag-sheet associations whose net vote score is at or below this threshold are
 * considered buried by the community and are omitted from the global tag list.
 */
export const TAG_SONG_HIDDEN_SCORE_THRESHOLD = -3

export const SheetTagsInputSchema = z.object({
  songId: z.string(),
  sheetId: z.string().optional(),
  sheetType: z.string(),
  sheetDifficulty: z.string(),
})

export const SheetTagSongSchema = z.object({
  id: z.number(),
  song_id: z.string(),
  sheet_id: z.string().optional(),
  sheet_type: z.string(),
  sheet_difficulty: z.string(),
  tag_id: z.number(),
  created_at: z.date().or(z.string()),
  created_by: z.string(),
  upvotes: z.number(),
  downvotes: z.number(),
  score: z.number(),
})

export const TagSongVoteValueSchema = z.union([z.literal(1), z.literal(-1)])

export const TagSongVoteInputSchema = z.object({
  tagSongId: z.number(),
  value: TagSongVoteValueSchema,
})

export const TagSongVoteResultSchema = z.object({
  tagSongId: z.number(),
  upvotes: z.number(),
  downvotes: z.number(),
  score: z.number(),
  userVote: z.number().nullable(),
})

/**
 * `tagSongIds` arrives as a repeated or comma-joined query parameter, so it is
 * normalized from either shape before validation.
 */
const TagSongIdsQuerySchema = z
  .union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))])
  .transform((value) => {
    const items: Array<string | number> = Array.isArray(value) ? [...value] : [value]
    return items
      .flatMap<string | number>((item) => (typeof item === 'number' ? [item] : item.split(',')))
      .map((item) => (typeof item === 'number' ? item : item.trim()))
      .filter((item) => item !== '')
      .map(Number)
  })
  .pipe(z.array(z.number().int().positive()).max(500))

export const TagSongUserVotesInputSchema = z.object({
  tagSongIds: TagSongIdsQuerySchema,
})

export const TagSongUserVotesResponseSchema = z.record(z.string(), z.number())

export const TagSongDetachInputSchema = z.object({
  tagSongId: z.number(),
})

export const TagSongDetachResultSchema = z.object({
  success: z.boolean(),
})

export const TagsListResponseSchema = z.object({
  tags: z.array(TagSchema),
  tagGroups: z.array(TagGroupSchema),
  tagSongs: z.array(TagSongSchema),
})

export const TagSongAttachSchema = z.object({
  songId: z.string(),
  sheetId: z.string().optional(),
  sheetType: z.string(),
  sheetDifficulty: z.string(),
  tagId: z.number(),
})

export const CreateTagSongInputSchema = TagSongAttachSchema

export const CreateCommentInputSchema = z.object({
  songId: z.string(),
  sheetId: z.string().optional(),
  sheetType: z.string(),
  sheetDifficulty: z.string(),
  parentId: z.number().optional(),
  content: z.string(),
})

export const CommentSchema = z.object({
  id: z.number(),
  created_at: z.date().or(z.string()),
})

export const FetchCommentsInputSchema = z.object({
  songId: z.string(),
  sheetId: z.string().optional(),
  sheetType: z.string(),
  sheetDifficulty: z.string(),
})

export const CommentWithProfileSchema = z.object({
  id: z.number(),
  author_id: z.string(),
  parent_id: z.number().nullable(),
  created_at: z.date().or(z.string()),
  content: z.string(),
  display_name: z.string().nullable(),
})

export const CreateAliasInputSchema = z.object({
  songId: z.string(),
  name: z.string(),
})

export const AliasSchema = z.object({
  song_id: z.string(),
  name: z.string(),
})

export const TrendingResultSchema = z.object({
  songId: z.string(),
})

export const TrendingResponseSchema = z.object({
  results: z.array(TrendingResultSchema),
  dateFrom: z.string(),
  dateTo: z.string(),
})

export const CatalogIdSchemeInputSchema = z
  .object({
    idScheme: z.enum(['legacy', 'public']).optional(),
  })
  .optional()

export const LxnsScoreSchema = z.object({
  id: z.number(),
  songName: z.string(),
  level: z.string(),
  levelIndex: z.number(),
  achievements: z.number(),
  fc: z.string().nullable(),
  fs: z.string().nullable(),
  type: z.string(),
  dxScore: z.number().optional(),
})

export const LxnsStartOutputSchema = z.object({
  scores: z.array(LxnsScoreSchema),
  count: z.number(),
})

export const MaishiftRegionSchema = z.enum(['jp', 'intl'])

export const MaishiftRecordSchema = z.object({
  chartId: z.number(),
  title: z.string(),
  type: z.string(),
  difficulty: z.string(),
  level: z.string(),
  internalLevel: z.number(),
  achievement: z.number(),
  combo: z.string(),
  sync: z.string(),
  dxScore: z.number().optional(),
  dxScoreMax: z.number().optional(),
})

export const MaishiftBestSchema = z.object({
  new: z.array(z.number()),
  old: z.array(z.number()),
})

export const MaishiftSongSchema = z.object({
  id: z.number().optional(),
  title: z.string(),
  artist: z.string().nullable().optional(),
  type: z.string(),
  charts: z.array(z.object({ id: z.number() })),
})

export const MaishiftStartOutputSchema = z.object({
  handle: z.string().nullable(),
  region: z.string(),
  syncedAt: z.string(),
  records: z.array(MaishiftRecordSchema),
  best: MaishiftBestSchema,
  songs: z.array(MaishiftSongSchema),
})

export const DivingFishRecordSchema = z.object({
  achievements: z.number(),
  fc: z.string().nullable().optional(),
  fs: z.string().nullable().optional(),
  level_index: z.number().int(),
  title: z.string(),
  type: z.string(),
  song_id: z.number().int(),
  dxScore: z.number().optional(),
})

export const DivingFishStartOutputSchema = z.object({
  username: z.string(),
  nickname: z.string().nullable().optional(),
  rating: z.number().nullable().optional(),
  additional_rating: z.number().nullable().optional(),
  plate: z.string().nullable().optional(),
  records: z.array(DivingFishRecordSchema),
  charts: z
    .object({
      dx: z.array(DivingFishRecordSchema),
      sd: z.array(DivingFishRecordSchema),
    })
    .nullable()
    .optional(),
})

export const KamaitachiSongSchema = z.object({
  id: z.union([z.string(), z.number()]),
  title: z.string(),
  artist: z.string().nullable().optional(),
  altTitles: z.array(z.string()).nullable().optional(),
})

export const KamaitachiPbSchema = z.object({
  chartID: z.string(),
  songID: z.union([z.string(), z.number()]),
  scoreData: z.object({
    percent: z.number(),
    lamp: z.string(),
    dxScore: z.number().nullable().optional(),
    optional: z
      .object({
        dxScore: z.number().nullable().optional(),
      })
      .nullable()
      .optional(),
  }),
  isPrimary: z.boolean().optional(),
})

export const KamaitachiChartSchema = z.object({
  chartID: z.string(),
  songID: z.union([z.string(), z.number()]).optional(),
  song: KamaitachiSongSchema.nullable().optional(),
  difficulty: z.string(),
  level: z.string().nullable().optional(),
  levelNum: z.number().nullable().optional(),
  isPrimary: z.boolean().optional(),
  data: z
    .object({
      inGameID: z.union([z.number(), z.string()]).nullable().optional(),
    })
    .nullable()
    .optional(),
})

export const KamaitachiStartOutputSchema = z.object({
  userId: z.string(),
  username: z.string().nullable(),
  pbs: z.array(KamaitachiPbSchema),
  charts: z.array(KamaitachiChartSchema),
  songs: z.array(KamaitachiSongSchema),
})

export const ArcadeGameSchema = z.object({
  id: z.string(),
  name: z.string(),
  manufacturer: z.string(),
})

export const ArcadeGamesListResponseSchema = z.object({
  items: z.array(ArcadeGameSchema),
})

export const ArcadeInstallationIdSchema = z.string().regex(/^dins_[23456789abcdefghjkmnpqrstvwxyz]{10}$/)
export const ArcadeVenueIdSchema = z.string().regex(/^dven_[23456789abcdefghjkmnpqrstvwxyz]{10}$/)

export const ArcadeInstallationSchema = z.object({
  id: ArcadeInstallationIdSchema,
  gameId: z.string(),
  gameName: z.string(),
  machineCount: z.number().int().nonnegative().optional(),
  version: z.string().optional(),
  cabinetModel: z.string().optional(),
  status: z.string().optional(),
  region: z.string().optional(),
  network: z.string().optional(),
  price: z.string().optional(),
  condition: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
  observedAt: z.string().datetime(),
})

export const ArcadeChainSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string(),
  countryCodes: z.array(z.string()),
})

export const ArcadeVenueSchema = z.object({
  id: ArcadeVenueIdSchema,
  name: z.string(),
  chainId: z.string().optional(),
  countryCode: z.string().optional(),
  region: z.string().optional(),
  city: z.string().optional(),
  address: z.string().optional(),
  postalCode: z.string().optional(),
  phone: z.string().optional(),
  websiteUrl: z.string().optional(),
  timezone: z.string().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  installations: z.array(ArcadeInstallationSchema),
})

const ArcadeGamesFilterSchema = z
  .union([z.string(), z.array(z.string())])
  .transform((value) =>
    (Array.isArray(value) ? value : [value])
      .flatMap((item) => item.split(','))
      .map((item) => item.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.string().max(64)).min(1).max(20))

const ArcadeChainsFilterSchema = z
  .union([z.string(), z.array(z.string())])
  .transform((value) =>
    (Array.isArray(value) ? value : [value])
      .flatMap((item) => item.split(','))
      .map((item) => item.trim())
      .filter(Boolean),
  )
  .pipe(
    z
      .array(
        z
          .string()
          .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
          .max(64),
      )
      .min(1)
      .max(50),
  )

export const ArcadeVenuesListInputSchema = z
  .object({
    minLatitude: z.coerce.number().min(-90).max(90).optional(),
    minLongitude: z.coerce.number().min(-180).max(180).optional(),
    maxLatitude: z.coerce.number().min(-90).max(90).optional(),
    maxLongitude: z.coerce.number().min(-180).max(180).optional(),
    games: ArcadeGamesFilterSchema.optional(),
    chains: ArcadeChainsFilterSchema.optional(),
    query: z.string().trim().min(1).max(100).optional(),
    status: z.string().trim().min(1).max(64).optional(),
  })
  .superRefine((value, ctx) => {
    const bbox = [value.minLatitude, value.minLongitude, value.maxLatitude, value.maxLongitude]
    const supplied = bbox.filter((coordinate) => coordinate !== undefined).length
    if (supplied !== 0 && supplied !== bbox.length) {
      ctx.addIssue({
        code: 'custom',
        message: 'All four bounding-box coordinates must be provided together',
        path: ['minLatitude'],
      })
    }
    if (value.minLatitude !== undefined && value.maxLatitude !== undefined && value.minLatitude > value.maxLatitude) {
      ctx.addIssue({
        code: 'custom',
        message: 'minLatitude must be less than or equal to maxLatitude',
        path: ['minLatitude'],
      })
    }
    if (
      value.minLongitude !== undefined &&
      value.maxLongitude !== undefined &&
      value.minLongitude > value.maxLongitude
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'minLongitude must be less than or equal to maxLongitude',
        path: ['minLongitude'],
      })
    }
  })

export const ArcadeVenuesListResponseSchema = z.object({
  items: z.array(ArcadeVenueSchema),
  chains: z.array(ArcadeChainSchema),
})

export const ArcadeVenueDetailInputSchema = z.object({
  id: ArcadeVenueIdSchema,
})

export const publicContractRoutes = {
  announcements: announcementsContract,
  appUpdate: appUpdateContract,
  tags: {
    list: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/tags',
          summary: 'List all tags, groups, and song associations',
          tags: ['Tags'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .input(CatalogIdSchemeInputSchema)
      .output(TagsListResponseSchema),
    attach: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/tags/attach',
          summary: 'Attach a tag to a song',
          tags: ['Tags'],
        }),
      )
      .input(TagSongAttachSchema)
      .output(z.object({ id: z.number() })),
    sheetTags: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/tags/sheet',
          summary: 'List tag associations for a single sheet, including buried ones, with vote breakdowns',
          tags: ['Tags'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .input(SheetTagsInputSchema)
      .output(z.array(SheetTagSongSchema)),
    vote: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/tags/vote',
          summary: 'Cast or change a vote on a tag-sheet association',
          tags: ['Tags'],
        }),
      )
      .input(TagSongVoteInputSchema)
      .output(TagSongVoteResultSchema),
    userVotes: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/tags/user-votes',
          summary: "Get the current user's votes for a set of tag-sheet associations",
          tags: ['Tags'],
        }),
      )
      .input(TagSongUserVotesInputSchema)
      .output(TagSongUserVotesResponseSchema),
    detach: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/tags/detach',
          summary: 'Remove a tag-sheet association created by the current user',
          tags: ['Tags'],
        }),
      )
      .input(TagSongDetachInputSchema)
      .output(TagSongDetachResultSchema),
  },
  comments: {
    report: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/comments/{commentId}/report',
          summary: 'Report and hide a comment for the current viewer',
          tags: ['Comments'],
        }),
      )
      .input(z.object({ commentId: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) }))
      .output(z.object({ success: z.boolean() })),
    blockAuthor: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/comments/{commentId}/block-author',
          summary: 'Block the author and report the selected comment',
          tags: ['Comments'],
        }),
      )
      .input(z.object({ commentId: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) }))
      .output(z.object({ success: z.boolean(), author_id: z.string() })),
    create: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/comments',
          summary: 'Create a new comment',
          tags: ['Comments'],
        }),
      )
      .input(CreateCommentInputSchema)
      .output(CommentSchema),
    list: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/comments',
          summary: 'List comments for a specific song sheet',
          tags: ['Comments'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .input(FetchCommentsInputSchema)
      .output(z.array(CommentWithProfileSchema)),
  },
  aliases: {
    list: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/aliases',
          summary: 'List all song aliases',
          tags: ['Aliases'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .input(CatalogIdSchemeInputSchema)
      .output(z.array(AliasSchema)),
    create: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/aliases',
          summary: 'Create a new song alias',
          tags: ['Aliases'],
        }),
      )
      .input(CreateAliasInputSchema)
      .output(z.object({ id: z.number() })),
  },
  analytics: {
    trending: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/analytics/trending',
          summary: 'Get trending sheets based on view counts',
          tags: ['Analytics'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .input(CatalogIdSchemeInputSchema)
      .output(TrendingResponseSchema),
  },
  arcades: {
    games: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/arcades/games',
          summary: 'List supported arcade games',
          tags: ['Arcades'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .output(ArcadeGamesListResponseSchema),
    venues: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/arcades/venues',
          summary: 'List arcade venues',
          tags: ['Arcades'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .input(ArcadeVenuesListInputSchema)
      .output(ArcadeVenuesListResponseSchema),
    venue: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/arcades/venues/{id}',
          summary: 'Get an arcade venue',
          tags: ['Arcades'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .input(ArcadeVenueDetailInputSchema)
      .output(ArcadeVenueSchema),
  },
  maimaiNet: {
    // Anonymous: whether SEGA's login pages are up, so the import UI can warn before anyone types credentials
    status: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/io/import/maimai-net/status',
          summary: 'Whether each maimai NET region is reachable or under SEGA maintenance',
          tags: ['Import'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .output(MaimaiNetStatusSchema),
    resolveIcon: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/maimai-net/resolve-icon',
          summary: 'Resolve a maimai NET icon filename to a DXRating CDN URL',
          tags: ['Import'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .input(
        z.object({
          region: z.enum(['jp', 'intl']),
          iconKey: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
        }),
      )
      .output(z.object({ iconUrl: z.string().nullable() })),
  },
  lxns: {
    authorize: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/lxns/authorize',
          summary: 'Get LXNS OAuth authorization URL',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(z.object({ url: z.string() })),
    complete: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/lxns/complete',
          summary: 'Finish connecting LXNS with the code and state from the OAuth callback',
          description:
            'Requires the session of the user who started the authorization. The state is consumed on every call; a different or missing session fails with FORBIDDEN or UNAUTHORIZED (`data.reason: session_mismatch | not_signed_in`) and saves nothing. An unknown, reused or expired state fails with BAD_REQUEST (`data.reason: invalid_state`).',
          tags: ['Import'],
        }),
      )
      .input(z.object({ code: z.string().min(1).max(2048), state: z.string().min(1).max(256) }))
      .output(z.object({ success: z.literal(true) })),
    status: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/io/import/lxns/status',
          summary: 'Check LXNS OAuth connection status',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(z.object({ connected: z.boolean() })),
    start: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/lxns/start',
          summary: 'Import scores from LXNS using stored OAuth token',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(LxnsStartOutputSchema),
    disconnect: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/lxns/disconnect',
          summary: 'Disconnect LXNS account',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(z.object({ success: z.boolean() })),
  },
  maishift: {
    authorize: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/maishift/authorize',
          summary: 'Get maishift OAuth authorization URL',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(z.object({ url: z.string() })),
    complete: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/maishift/complete',
          summary: 'Finish connecting maishift with the code and state from the OAuth callback',
          description:
            'Requires the session of the user who started the authorization. The state is consumed on every call; a different or missing session fails with FORBIDDEN or UNAUTHORIZED (`data.reason: session_mismatch | not_signed_in`) and saves nothing. An unknown, reused or expired state fails with BAD_REQUEST (`data.reason: invalid_state`).',
          tags: ['Import'],
        }),
      )
      .input(z.object({ code: z.string().min(1).max(2048), state: z.string().min(1).max(256) }))
      .output(z.object({ success: z.literal(true) })),
    status: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/io/import/maishift/status',
          summary: 'Check maishift OAuth connection status and server configuration',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(
        z.object({
          connected: z.boolean(),
          handle: z.string().nullable(),
          configured: z.boolean(),
          oauthConfigured: z.boolean(),
        }),
      ),
    start: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/maishift/start',
          summary: 'Import scores from maishift using stored OAuth token',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .input(z.object({ region: MaishiftRegionSchema }))
      .output(MaishiftStartOutputSchema),
    disconnect: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/maishift/disconnect',
          summary: 'Disconnect maishift account',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(z.object({ success: z.boolean() })),
    publicRecords: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/io/import/maishift/public-records',
          summary: 'Fetch public maishift profile records by handle',
          tags: ['Import'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .input(z.object({ handle: z.string().trim().min(1).max(64), region: MaishiftRegionSchema }))
      .output(MaishiftStartOutputSchema),
  },
  divingFish: {
    authorize: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/diving-fish/authorize',
          summary: 'Get Diving-Fish OAuth authorization URL',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(z.object({ url: z.string() })),
    complete: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/diving-fish/complete',
          summary: 'Finish connecting Diving-Fish with the code and state from the OAuth callback',
          description:
            'Requires the session of the user who started the authorization. The state is consumed on every call; a different or missing session fails with FORBIDDEN or UNAUTHORIZED (`data.reason: session_mismatch | not_signed_in`) and saves nothing. An unknown, reused or expired state fails with BAD_REQUEST (`data.reason: invalid_state`).',
          tags: ['Import'],
        }),
      )
      .input(z.object({ code: z.string().min(1).max(2048), state: z.string().min(1).max(256) }))
      .output(z.object({ success: z.literal(true) })),
    status: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/io/import/diving-fish/status',
          summary: 'Check Diving-Fish OAuth connection status and server configuration',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(
        z.object({
          connected: z.boolean(),
          username: z.string().nullable(),
          oauthConfigured: z.boolean(),
        }),
      ),
    start: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/diving-fish/start',
          summary: 'Import full scores from Diving-Fish using stored OAuth token',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(DivingFishStartOutputSchema),
    disconnect: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/diving-fish/disconnect',
          summary: 'Disconnect Diving-Fish account',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(z.object({ success: z.boolean() })),
  },
  kamaitachi: {
    authorize: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/kamaitachi/authorize',
          summary: 'Get Kamaitachi OAuth authorization URL',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(z.object({ url: z.string() })),
    complete: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/kamaitachi/complete',
          summary: 'Finish connecting Kamaitachi with the code and state from the OAuth callback',
          description:
            'Requires the session of the user who started the authorization. The state is consumed on every call; a different or missing session fails with FORBIDDEN or UNAUTHORIZED (`data.reason: session_mismatch | not_signed_in`) and saves nothing. An unknown, reused or expired state fails with BAD_REQUEST (`data.reason: invalid_state`).',
          tags: ['Import'],
        }),
      )
      .input(z.object({ code: z.string().min(1).max(2048), state: z.string().min(1).max(256) }))
      .output(z.object({ success: z.literal(true) })),
    status: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/io/import/kamaitachi/status',
          summary: 'Check Kamaitachi OAuth connection status and server configuration',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(
        z.object({
          connected: z.boolean(),
          userId: z.string().nullable(),
          username: z.string().nullable(),
          oauthConfigured: z.boolean(),
        }),
      ),
    start: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/kamaitachi/start',
          summary: 'Import scores from Kamaitachi using stored OAuth token',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(KamaitachiStartOutputSchema),
    disconnect: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/kamaitachi/disconnect',
          summary: 'Disconnect Kamaitachi account',
          tags: ['Import'],
        }),
        credentials('secret'),
      )
      .output(z.object({ success: z.boolean() })),
    publicRecords: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/io/import/kamaitachi/public-records',
          summary: 'Fetch public Kamaitachi personal bests by username or user ID',
          tags: ['Import'],
          spec: (spec) => ({ ...spec, security: [] }),
        }),
      )
      .input(z.object({ user: z.string().trim().min(1).max(64) }))
      .output(KamaitachiStartOutputSchema),
  },
  me: meContract,
}

export const publicAppContract = oc.router(publicContractRoutes)