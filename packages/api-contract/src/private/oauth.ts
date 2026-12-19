import { oc as contractBuilder } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { z } from 'zod'
import { AgentScopeSchema } from '../agent-scopes.ts'
import { credentials } from '../credentials.ts'
import { SaveIdSchema } from './cloud-save.ts'
import { PgText, PgTimestamp } from './storable.ts'

const oc = contractBuilder.errors({})

const OAUTH_TAGS = ['internal', 'account']

export const OAuthClientRegistrationTypeSchema = z.enum(['dcr', 'allowlisted'])
export const OAuthGrantIdSchema = PgText.regex(/^dgrt_[\w-]{1,64}$/)
export const OAuthClientIdSchema = PgText.trim().min(1).max(128)

export const OAuthAuthorizePreviewInputSchema = z.strictObject({
  clientId: OAuthClientIdSchema,
  redirectUri: PgText.trim().min(1).max(2048),
  responseType: PgText.trim().min(1).max(64),
  scope: PgText.trim().max(512).optional(),
  codeChallenge: PgText.trim().min(1).max(256),
  codeChallengeMethod: PgText.trim().min(1).max(64),
  state: PgText.max(1024).optional(),
  resource: PgText.trim().max(2048).optional(),
})
export type OAuthAuthorizePreviewInput = z.input<typeof OAuthAuthorizePreviewInputSchema>

export const OAuthClientPreviewSchema = z.object({
  clientId: OAuthClientIdSchema,
  clientName: PgText,
  clientUri: PgText.nullable(),
  registrationType: OAuthClientRegistrationTypeSchema,
  redirectUri: PgText,
  redirectOrigin: PgText,
})

export const OAuthAuthorizePreviewDTOSchema = z.object({
  client: OAuthClientPreviewSchema,
  allowedScopes: z.array(AgentScopeSchema),
  requestedScopes: z.array(AgentScopeSchema),
  cloudSaveEnabled: z.boolean(),
})
export type OAuthAuthorizePreviewDTO = z.output<typeof OAuthAuthorizePreviewDTOSchema>

export const OAuthAuthorizeDecisionInputSchema = z.strictObject({
  clientId: OAuthClientIdSchema,
  redirectUri: PgText.trim().min(1).max(2048),
  responseType: z.literal('code'),
  codeChallenge: PgText.trim().min(43).max(128),
  codeChallengeMethod: z.literal('S256'),
  state: PgText.max(1024).optional(),
  resource: PgText.trim().max(2048).optional(),
  decision: z.enum(['approve', 'deny']),
  scopes: z
    .array(AgentScopeSchema)
    .max(3)
    .refine((scopes) => new Set(scopes).size === scopes.length, { message: 'Duplicate scopes are not allowed' }),
  pinnedSaveId: SaveIdSchema.nullish(),
})
export type OAuthAuthorizeDecisionInput = z.input<typeof OAuthAuthorizeDecisionInputSchema>

export const OAuthAuthorizeDecisionDTOSchema = z.object({
  redirectUrl: PgText,
})
export type OAuthAuthorizeDecisionDTO = z.output<typeof OAuthAuthorizeDecisionDTOSchema>

export const OAuthGrantDTOSchema = z.object({
  id: OAuthGrantIdSchema,
  clientId: OAuthClientIdSchema,
  clientName: PgText,
  clientUri: PgText.nullable(),
  registrationType: OAuthClientRegistrationTypeSchema,
  scopes: z.array(AgentScopeSchema),
  pinnedSaveId: SaveIdSchema.nullable(),
  pinnedSaveName: PgText.nullable(),
  createdAt: PgTimestamp,
  lastUsedAt: PgTimestamp.nullable(),
  revokedAt: PgTimestamp.nullable(),
})
export type OAuthGrantDTO = z.output<typeof OAuthGrantDTOSchema>

export const OAuthGrantListDTOSchema = z.object({
  grants: z.array(OAuthGrantDTOSchema),
})

export const RevokeOAuthGrantInputSchema = z.strictObject({
  id: PgText.trim().min(1).max(128),
})

export const oauthContract = {
  authorizePreview: oc
    .meta(
      openapi({
        method: 'POST',
        path: '/me/oauth/authorize/preview',
        summary: 'Validate an OAuth 2.1 authorization request and return client consent metadata',
        tags: OAUTH_TAGS,
      }),
      credentials('secret'),
    )
    .input(OAuthAuthorizePreviewInputSchema)
    .output(OAuthAuthorizePreviewDTOSchema),
  authorizeDecision: oc
    .meta(
      openapi({
        method: 'POST',
        path: '/me/oauth/authorize/decision',
        summary: 'Approve or deny an OAuth 2.1 authorization request and return the redirect URL',
        tags: OAUTH_TAGS,
      }),
      credentials('secret'),
    )
    .input(OAuthAuthorizeDecisionInputSchema)
    .output(OAuthAuthorizeDecisionDTOSchema),
  listGrants: oc
    .meta(
      openapi({
        method: 'GET',
        path: '/me/oauth/grants',
        summary: "List the signed-in user's connected OAuth 2.1 grants",
        tags: OAUTH_TAGS,
      }),
      credentials('secret'),
    )
    .output(OAuthGrantListDTOSchema),
  revokeGrant: oc
    .meta(
      openapi({
        method: 'POST',
        path: '/me/oauth/grants/{id}/revoke',
        summary: 'Revoke a connected OAuth 2.1 grant and all of its issued tokens',
        tags: OAUTH_TAGS,
      }),
      credentials('secret'),
    )
    .input(RevokeOAuthGrantInputSchema)
    .output(z.object({ revoked: z.boolean() })),
}