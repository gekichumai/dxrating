import {
  AGENT_IMPORT_PROVIDERS,
  MeRecordsListInputSchema,
  MeRecordScoreInputSchema,
  MeRegionSchema,
  MeSaveIdSchema,
  MeSheetIdSchema,
  MeTriggerImportInputSchema,
  type AgentScope,
} from '@gekichumai/api-contract'
import { type McpServer, type CallToolResult, type ToolAnnotations } from '@modelcontextprotocol/server'
import { Effect } from 'effect'
import { z } from 'zod'
import type { ApplicationServices } from '../../runtime'
import {
  getMyBest50,
  getMyPlateProgress,
  getMyRecommendations,
  listMyPlaylogs,
  listMyRatingSnapshots,
  listMyRecords,
  listMySaves,
  recordMyScore,
  triggerMyImport,
} from '../agent-io/handlers'
import {
  AgentAuthError,
  AgentSaveError,
  AgentToolError,
  hasAgentScope,
  type AuthenticatedAgent,
} from '../agent-io/principal'
import { structured, toolError } from './output'

export const PERSONAL_MCP_TOOL_NAMES: readonly string[] = [
  'list_my_saves',
  'get_my_best50',
  'list_my_records',
  'get_my_plate_progress',
  'get_my_recommendations',
  'list_my_rating_snapshots',
  'list_my_playlogs',
  'trigger_my_import',
  'record_my_score',
]

export interface PersonalMcpContext {
  readonly agent: AuthenticatedAgent
  readonly run: <A, E>(effect: Effect.Effect<A, E, ApplicationServices>) => Promise<A>
}

const READ_ANNOTATIONS = (title: string): ToolAnnotations => ({
  title,
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
})

const IMPORT_ANNOTATIONS = (title: string): ToolAnnotations => ({
  title,
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
})

const WRITE_ANNOTATIONS = (title: string): ToolAnnotations => ({
  title,
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
})

function formatAgentFailure(error: unknown): string {
  if (error instanceof AgentAuthError || error instanceof AgentSaveError || error instanceof AgentToolError) {
    if (error instanceof AgentToolError && error.data) {
      return `${error.message} (${JSON.stringify(error.data)})`
    }
    return error.message
  }
  return 'Unexpected error running personal tool.'
}

async function executePersonalTool<A extends Record<string, unknown>, E>(
  ctx: PersonalMcpContext,
  effect: Effect.Effect<A, E, ApplicationServices>,
): Promise<CallToolResult> {
  return ctx.run(
    effect.pipe(
      Effect.map((value) => structured(value)),
      Effect.catch((error) => Effect.succeed(toolError(formatAgentFailure(error)))),
    ),
  )
}

interface ToolRegistration {
  readonly name: string
  readonly scope: AgentScope
  readonly register: (server: McpServer, ctx: PersonalMcpContext) => void
}

const SaveSelectShape = {
  saveId: MeSaveIdSchema.optional().describe(
    'Target save ID (dsav_...); optional unless multiple non-empty saves exist',
  ),
  region: MeRegionSchema.optional().describe('Region filter/override: jp, intl, cn, or _generic'),
}

const PERSONAL_TOOL_REGISTRATIONS: readonly ToolRegistration[] = [
  {
    name: 'list_my_saves',
    scope: 'scores:read',
    register: (server, ctx) => {
      server.registerTool(
        'list_my_saves',
        {
          title: 'List My Saves',
          description:
            'List cloud saves accessible to this personal token along with record counts and latest snapshots.',
          inputSchema: {},
          annotations: READ_ANNOTATIONS('List My Saves'),
        },
        () => executePersonalTool(ctx, listMySaves(ctx.agent)),
      )
    },
  },
  {
    name: 'get_my_best50',
    scope: 'scores:read',
    register: (server, ctx) => {
      server.registerTool(
        'get_my_best50',
        {
          title: 'Get My Best 50',
          description: 'Compute B15, B35, total Rating, and floor thresholds from the user’s saved scores.',
          inputSchema: SaveSelectShape,
          annotations: READ_ANNOTATIONS('Get My Best 50'),
        },
        (input) => executePersonalTool(ctx, getMyBest50(ctx.agent, input)),
      )
    },
  },
  {
    name: 'list_my_records',
    scope: 'scores:read',
    register: (server, ctx) => {
      server.registerTool(
        'list_my_records',
        {
          title: 'List My Records',
          description:
            'List and filter saved chart scores (by query, songId, sheetId, difficulty, type, level range, version, plate, verification, or source).',
          inputSchema: MeRecordsListInputSchema.shape,
          annotations: READ_ANNOTATIONS('List My Records'),
        },
        (input) => executePersonalTool(ctx, listMyRecords(ctx.agent, input)),
      )
    },
  },
  {
    name: 'get_my_plate_progress',
    scope: 'scores:read',
    register: (server, ctx) => {
      server.registerTool(
        'get_my_plate_progress',
        {
          title: 'Get My Plate Progress',
          description:
            'Get progress toward version plates (極/将/神/舞舞/覇者); pass plate ID (e.g. kagami-shin) for remaining charts.',
          inputSchema: {
            ...SaveSelectShape,
            plate: z
              .string()
              .trim()
              .min(1)
              .max(64)
              .optional()
              .describe('Optional plate ID such as kagami-shin or mai-kiwami'),
          },
          annotations: READ_ANNOTATIONS('Get My Plate Progress'),
        },
        (input) => executePersonalTool(ctx, getMyPlateProgress(ctx.agent, input)),
      )
    },
  },
  {
    name: 'get_my_recommendations',
    scope: 'scores:read',
    register: (server, ctx) => {
      server.registerTool(
        'get_my_recommendations',
        {
          title: 'Get My Recommendations',
          description: 'Recommend charts and achievement targets that raise the user’s B50 Rating.',
          inputSchema: {
            ...SaveSelectShape,
            targetRating: z.coerce.number().int().min(0).max(25000).optional(),
            limit: z.coerce.number().int().min(1).max(100).optional(),
          },
          annotations: READ_ANNOTATIONS('Get My Recommendations'),
        },
        (input) => executePersonalTool(ctx, getMyRecommendations(ctx.agent, input)),
      )
    },
  },
  {
    name: 'list_my_rating_snapshots',
    scope: 'scores:read',
    register: (server, ctx) => {
      server.registerTool(
        'list_my_rating_snapshots',
        {
          title: 'List My Rating Snapshots',
          description: 'List historical B15/B35/B50 rating snapshots for a save.',
          inputSchema: {
            ...SaveSelectShape,
            limit: z.coerce.number().int().min(1).max(100).optional(),
          },
          annotations: READ_ANNOTATIONS('List My Rating Snapshots'),
        },
        (input) => executePersonalTool(ctx, listMyRatingSnapshots(ctx.agent, input)),
      )
    },
  },
  {
    name: 'list_my_playlogs',
    scope: 'scores:read',
    register: (server, ctx) => {
      server.registerTool(
        'list_my_playlogs',
        {
          title: 'List My Playlogs',
          description:
            'List recent playlogs with 5x5 judgement breakdowns, FAST/LATE ratios, and % / DX Score loss analysis.',
          inputSchema: {
            ...SaveSelectShape,
            sheetId: MeSheetIdSchema.optional(),
            limit: z.coerce.number().int().min(1).max(100).optional(),
          },
          annotations: READ_ANNOTATIONS('List My Playlogs'),
        },
        (input) => executePersonalTool(ctx, listMyPlaylogs(ctx.agent, input)),
      )
    },
  },
  {
    name: 'trigger_my_import',
    scope: 'imports:trigger',
    register: (server, ctx) => {
      server.registerTool(
        'trigger_my_import',
        {
          title: 'Trigger My Import',
          description: `Trigger a server-side import from a connected provider (${AGENT_IMPORT_PROVIDERS.join(', ')}).`,
          inputSchema: MeTriggerImportInputSchema.shape,
          annotations: IMPORT_ANNOTATIONS('Trigger My Import'),
        },
        (input) => executePersonalTool(ctx, triggerMyImport(ctx.agent, input)),
      )
    },
  },
  {
    name: 'record_my_score',
    scope: 'scores:write',
    register: (server, ctx) => {
      server.registerTool(
        'record_my_score',
        {
          title: 'Record My Score',
          description:
            'Record or update a single chart score (achievement in 1/10000%, e.g. 1007543 = 100.7543%). ' +
            'Impossible scores are rejected, and verified scores require overrideVerified=true with matching baseRevision to downgrade.',
          inputSchema: MeRecordScoreInputSchema.shape,
          annotations: WRITE_ANNOTATIONS('Record My Score'),
        },
        (input) => executePersonalTool(ctx, recordMyScore(ctx.agent, input)),
      )
    },
  },
]

export function registerPersonalMcpTools(server: McpServer, ctx: PersonalMcpContext): void {
  for (const reg of PERSONAL_TOOL_REGISTRATIONS) {
    if (hasAgentScope(ctx.agent.principal, reg.scope)) {
      reg.register(server, ctx)
    }
  }
}