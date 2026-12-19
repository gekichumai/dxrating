import { credentials, privateContractRoutes, publicContractRoutes } from '@gekichumai/api-contract'
import { oc as contractBuilder } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { z } from 'zod'

const oc = contractBuilder.errors({})

const AchievementRecordSchema = z.object({
  sheet: z.object({
    songId: z.string(),
    type: z.string(),
    difficulty: z.string(),
  }),
  achievement: z.object({
    rate: z.number(),
    dxScore: z.object({
      achieved: z.number(),
      total: z.number(),
    }),
    flags: z.array(
      z.enum([
        'fullCombo',
        'fullCombo+',
        'allPerfect',
        'allPerfect+',
        'syncPlay',
        'fullSync',
        'fullSync+',
        'fullSyncDX',
        'fullSyncDX+',
      ]),
    ),
  }),
})

const MusicRecordSchema = AchievementRecordSchema

const JudgementRowSchema = z.object({
  criticalPerfect: z.number().int(),
  perfect: z.number().int(),
  great: z.number().int(),
  good: z.number().int(),
  miss: z.number().int(),
})

const CountOfTotalSchema = z.object({ achieved: z.number().int(), total: z.number().int() })

// gekichumai/meta#90: a play's judgement table, read from its playlog detail page. Sent only when the request asks
// for `playlogDetails` and the page could be read; older clients never see it.
const PlaylogDetailSchema = z
  .object({
    judgements: z.object({
      tap: JudgementRowSchema,
      hold: JudgementRowSchema,
      slide: JudgementRowSchema,
      touch: JudgementRowSchema.nullable().describe('null on Standard charts, which have no TOUCH notes'),
      break: JudgementRowSchema,
    }),
    fast: z.number().int().nullable(),
    late: z.number().int().nullable(),
    maxCombo: CountOfTotalSchema.nullable(),
    maxSync: CountOfTotalSchema.nullable().describe('null for a play without a sync partner'),
  })
  .describe("The play's judgement table, FAST/LATE, MAX COMBO and MAX SYNC from maimai NET's playlog detail page")

const RecentRecordSchema = AchievementRecordSchema.and(
  z.object({
    play: z.object({
      track: z.number(),
      timestamp: z.string().optional(),
    }),
    playlogDetail: PlaylogDetailSchema.optional(),
  }),
)

const PlaylogDetailsRequestSchema = z
  .object({
    after: z.iso
      .datetime({ offset: true })
      .nullish()
      .describe('Only plays strictly after this instant (the newest play the caller already has); omit for all'),
  })
  .describe(
    'Also read the playlog detail page of each new recent play (at most 50, best effort) and return its judgement table as `playlogDetail`',
  )

/**
 * The player as maimai NET shows them (meta#88), added in 2026-11: optional, and every field in it optional, so older
 * clients keep working. Icons and nameplates are full CDN URLs (https://shama.dxrating.net/...), never maimai NET's
 * file names or game ids; one we cannot resolve yet is left out.
 */
const NetPlayerProfileSchema = z.object({
  name: z.string().optional().meta({ description: "The player's name on maimai NET" }),
  title: z
    .object({
      text: z.string(),
      rarity: z
        .string()
        .optional()
        .meta({ description: 'The colour of the title: normal, bronze, silver, gold, rainbow...' }),
    })
    .optional(),
  iconUrl: z.url().optional().meta({ description: "The player's icon on the DXRating CDN" }),
  nameplateUrl: z.url().optional().meta({ description: "The player's nameplate on the DXRating CDN" }),
})

const ChartOgImageInputSchema = z.object({
  songId: z.string(),
  type: z.string(),
  difficulty: z.string(),
  // The page's language, for the card's few labels; anything else renders English
  locale: z.string().optional(),
})

const SongOgImageInputSchema = z.object({
  songId: z.string(),
  locale: z.string().optional(),
})

const ChartOgImageOutputSchema = z.object({
  headers: z.record(z.string(), z.string()),
  body: z.instanceof(Blob),
})

/** `POST /io/import/maimai-net`, exported for tests */
export const MaimaiFetchRecordsInputSchema = z.object({
  id: z.string(),
  password: z.string(),
  region: z.enum(['jp', 'intl']),
  playlogDetails: PlaylogDetailsRequestSchema.optional(),
})
export const MaimaiFetchRecordsOutputSchema = z.object({
  recentRecords: z.array(RecentRecordSchema),
  musicRecords: z.array(MusicRecordSchema),
  playerProfile: NetPlayerProfileSchema.optional(),
})

/** The `data` of a maimai NET failure of `POST /io/import/maimai-net` (`netImportOrpcError`) */
const netFailureData = <C extends [string, ...string[]]>(codes: C) =>
  z.object({
    code: z.enum(codes).meta({ description: 'The stable NET failure code, the same as the SSE route sends' }),
    netErrorCode: z.string().optional().meta({ description: 'The ERROR CODE maimai NET showed on its error page' }),
  })

/**
 * The failures of `POST /io/import/maimai-net` that come from maimai NET (gekichumai/dxrating-ios#242): each has its
 * status and a stable `data.code`. `message` is a fixed sentence in the request's Accept-Language, for clients that
 * show it as it is; others word `data.code` themselves. Anything else is a plain 500.
 */
export const MaimaiFetchRecordsErrors = {
  SERVICE_UNAVAILABLE: {
    message: 'maimai NET is under maintenance',
    data: netFailureData(['NET_MAINTENANCE']).extend({
      retryAfter: z.iso.datetime().optional().meta({
        description: 'When the maintenance ends, if known (the daily 4:00-7:00 JST window of the Japanese server)',
      }),
      retryAfterSeconds: z
        .number()
        .int()
        .positive()
        .optional()
        .meta({ description: 'Seconds until `retryAfter`; also sent as `Retry-After`' }),
    }),
  },
  BAD_REQUEST: {
    message: 'maimai NET did not accept the SEGA ID or password, or SEGA has locked the SEGA ID for a while',
    data: netFailureData(['INVALID_CREDENTIALS', 'LOGIN_RESTRICTED']),
  },
  UNPROCESSABLE_CONTENT: {
    message: 'maimai NET offered no usable Aime card',
    data: netFailureData(['AIME_CARD_UNAVAILABLE']),
  },
  BAD_GATEWAY: {
    message: 'maimai NET could not be read',
    data: netFailureData(['TOKEN_ERROR', 'UNKNOWN_ERROR', 'INTERNAL_ERROR', 'NET_UNREACHABLE']),
  },
} as const

export const appContract = oc.router({
  ...publicContractRoutes,
  ...privateContractRoutes,
  maimai: {
    fetchRecords: oc
      .meta(
        openapi({
          method: 'POST',
          path: '/io/import/maimai-net',
          summary: 'Fetch records from MaimaiNET',
          tags: ['Import'],
        }),
        credentials('sega'),
      )
      .errors(MaimaiFetchRecordsErrors)
      .input(MaimaiFetchRecordsInputSchema)
      .output(MaimaiFetchRecordsOutputSchema),
  },
  chartOgImage: {
    render: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/songs/{songId}/{type}/{difficulty}/og-image',
          summary: 'Render chart OpenGraph image',
          tags: ['internal'],
          outputStructure: 'detailed',
        }),
      )
      .input(ChartOgImageInputSchema)
      .output(ChartOgImageOutputSchema),
  },
  songOgImage: {
    render: oc
      .meta(
        openapi({
          method: 'GET',
          path: '/songs/{songId}/og-image',
          summary: 'Render song OpenGraph image',
          tags: ['internal'],
          outputStructure: 'detailed',
        }),
      )
      .input(SongOgImageInputSchema)
      .output(ChartOgImageOutputSchema),
  },
})