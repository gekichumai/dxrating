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
const RecentRecordSchema = AchievementRecordSchema.and(
  z.object({
    play: z.object({
      track: z.number(),
      timestamp: z.string().optional(),
    }),
  }),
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
      .input(
        z.object({
          id: z.string(),
          password: z.string(),
          region: z.enum(['jp', 'intl']),
        }),
      )
      .output(
        z.object({
          recentRecords: z.array(RecentRecordSchema),
          musicRecords: z.array(MusicRecordSchema),
          playerProfile: NetPlayerProfileSchema.optional(),
        }),
      ),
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