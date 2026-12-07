import { oc as contractBuilder } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { z } from 'zod'
import { AgentScopeSchema } from '../agent-scopes.ts'
import { credentials } from '../credentials.ts'
import { SaveIdSchema } from './cloud-save.ts'
import { PgInteger, PgText, PgTimestamp } from './storable.ts'

const oc = contractBuilder.errors({})

const TOKEN_TAGS = ['internal', 'account']

export const PersonalAccessTokenIdSchema = PgText.regex(/^dpat_[\w-]{1,64}$/)

export const PersonalAccessTokenDTOSchema = z.object({
  id: PersonalAccessTokenIdSchema,
  name: PgText,
  tokenPrefix: PgText,
  scopes: z.array(AgentScopeSchema),
  pinnedSaveId: SaveIdSchema.nullable(),
  pinnedSaveName: PgText.nullable(),
  expiresAt: PgTimestamp.nullable(),
  lastUsedAt: PgTimestamp.nullable(),
  revokedAt: PgTimestamp.nullable(),
  createdAt: PgTimestamp,
})
export type PersonalAccessTokenDTO = z.output<typeof PersonalAccessTokenDTOSchema>

export const PersonalAccessTokenListSchema = z.object({
  tokens: z.array(PersonalAccessTokenDTOSchema),
})

export const CreatePersonalAccessTokenInputSchema = z.strictObject({
  name: PgText.trim().min(1).max(64),
  scopes: z
    .array(AgentScopeSchema)
    .min(1)
    .max(3)
    .refine((scopes) => new Set(scopes).size === scopes.length, { message: 'Duplicate scopes are not allowed' }),
  pinnedSaveId: SaveIdSchema.nullish(),
  expiresInDays: PgInteger.min(1).max(3650).nullish(),
})
export type CreatePersonalAccessTokenInput = z.input<typeof CreatePersonalAccessTokenInputSchema>

export const CreatePersonalAccessTokenOutputSchema = z.object({
  token: PersonalAccessTokenDTOSchema,
  plaintextToken: PgText,
})

export const RevokePersonalAccessTokenInputSchema = z.strictObject({
  id: PgText.trim().min(1).max(128),
})

export const tokensContract = {
  list: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/me/tokens',
        summary: "List the signed-in user's personal access tokens (prefix and metadata only)",
        tags: TOKEN_TAGS,
      }),
      credentials('secret'),
    )
    .output(PersonalAccessTokenListSchema),
  create: oc
    .meta(
      openapi({
        method: 'POST',
        path: '/me/tokens',
        summary: 'Create a personal access token (returns the plaintext token once)',
        tags: TOKEN_TAGS,
      }),
      credentials('secret'),
    )
    .input(CreatePersonalAccessTokenInputSchema)
    .output(CreatePersonalAccessTokenOutputSchema),
  revoke: oc
    .meta(
      openapi({
        method: 'POST',
        path: '/me/tokens/{id}/revoke',
        summary: 'Revoke a personal access token',
        tags: TOKEN_TAGS,
      }),
      credentials('secret'),
    )
    .input(RevokePersonalAccessTokenInputSchema)
    .output(z.object({ revoked: z.boolean() })),
}