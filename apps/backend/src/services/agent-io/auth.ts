import { createHash, randomBytes } from 'node:crypto'
import { AGENT_SCOPES, type AgentScope } from '@gekichumai/api-contract'
import { Clock, Effect } from 'effect'
import { Database } from '../../db/index'
import { viewerFromAgent } from '../../proofs/viewer-is'
import { FeatureFlags } from '../feature-flags'
import { type AgentResourceAudience, classifyOAuthResource } from '../oauth-as/resource'
import { AgentAuthError, type AgentPrincipal, type AuthenticatedAgent } from './principal'

export const PAT_TOKEN_PREFIX = 'dxr_pat_'
export const OAUTH_ACCESS_TOKEN_PREFIX = 'dxr_oat_'
const PAT_SECRET_BYTES = 32
const PAT_TOKEN_PATTERN = /^dxr_pat_[A-Za-z0-9_-]{43}$/
const OAUTH_ACCESS_TOKEN_PATTERN = /^dxr_oat_[A-Za-z0-9_-]{43}$/
const VALID_SCOPE_SET: ReadonlySet<string> = new Set(AGENT_SCOPES)

export interface GeneratedPatToken {
  readonly plaintextToken: string
  readonly tokenPrefix: string
  readonly tokenHash: string
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function generatePatToken(): GeneratedPatToken {
  const secret = randomBytes(PAT_SECRET_BYTES).toString('base64url')
  const plaintextToken = `${PAT_TOKEN_PREFIX}${secret}`
  return {
    plaintextToken,
    tokenPrefix: plaintextToken.slice(0, 16),
    tokenHash: sha256Hex(plaintextToken),
  }
}

export function parseBearerToken(authorizationHeader: string | null | undefined): string | null {
  if (!authorizationHeader) return null
  const trimmed = authorizationHeader.trim()
  const match = /^Bearer\s+(\S+)$/i.exec(trimmed)
  return match?.[1] ?? null
}

interface PatLookupRow {
  id: string
  user_id: string
  scopes: string[]
  pinned_save_id: string | null
  expires_at: Date | null
  revoked_at: Date | null
}

function parseScopes(raw: readonly string[]): ReadonlySet<AgentScope> {
  const result = new Set<AgentScope>()
  for (const scope of raw) {
    if (VALID_SCOPE_SET.has(scope)) {
      result.add(scope as AgentScope)
    }
  }
  return result
}

export const authenticatePat = (
  rawToken: string,
): Effect.Effect<AuthenticatedAgent, AgentAuthError, Database | FeatureFlags> =>
  Effect.gen(function* () {
    if (!PAT_TOKEN_PATTERN.test(rawToken)) {
      return yield* new AgentAuthError({
        code: 'invalid_token',
        message: 'Invalid personal access token.',
      })
    }

    const database = yield* Database
    const featureFlags = yield* FeatureFlags
    const tokenHash = sha256Hex(rawToken)

    const { rows } = yield* database
      .raw<PatLookupRow>(
        'AgentAuth.findPatByHash',
        `SELECT id, user_id, scopes, pinned_save_id, expires_at, revoked_at
         FROM personal_access_tokens
         WHERE token_hash = $1
         LIMIT 1`,
        [tokenHash],
      )
      .pipe(
        Effect.mapError(
          () =>
            new AgentAuthError({
              code: 'invalid_token',
              message: 'Failed to verify personal access token.',
            }),
        ),
      )

    const row = rows[0]
    if (!row) {
      return yield* new AgentAuthError({
        code: 'invalid_token',
        message: 'Invalid personal access token.',
      })
    }

    if (row.revoked_at !== null) {
      return yield* new AgentAuthError({
        code: 'revoked_token',
        message: 'Personal access token has been revoked.',
      })
    }

    const nowMs = yield* Clock.currentTimeMillis
    if (row.expires_at !== null && row.expires_at.getTime() <= nowMs) {
      return yield* new AgentAuthError({
        code: 'expired_token',
        message: 'Personal access token has expired.',
      })
    }

    const cloudSaveEnabled = yield* featureFlags.isEnabled('cloud_save', row.user_id).pipe(
      Effect.mapError(
        () =>
          new AgentAuthError({
            code: 'cloud_save_disabled',
            message: 'Cloud save access could not be verified.',
          }),
      ),
    )

    if (!cloudSaveEnabled) {
      return yield* new AgentAuthError({
        code: 'cloud_save_disabled',
        message: 'Cloud save is disabled for this account.',
      })
    }

    // Best-effort last_used_at update so auth stays deterministic in tests and resilient to transient write issues.
    yield* database
      .raw('AgentAuth.touchPatLastUsed', `UPDATE personal_access_tokens SET last_used_at = NOW() WHERE id = $1`, [
        row.id,
      ])
      .pipe(Effect.ignore)

    const principal: AgentPrincipal = {
      kind: 'pat',
      id: row.id,
      userId: row.user_id,
      scopes: parseScopes(row.scopes),
      pinnedSaveId: row.pinned_save_id,
    }

    return {
      principal,
      viewer: viewerFromAgent(row.user_id),
    }
  })

interface OAuthAccessTokenLookupRow {
  token_id: string
  grant_id: string
  user_id: string
  scopes: string[]
  pinned_save_id: string | null
  grant_resource: string | null
  access_expires_at: Date
  rotated_at: Date | null
  token_revoked_at: Date | null
  grant_revoked_at: Date | null
  client_revoked_at: Date | null
}

export const authenticateOAuthAccessToken = (
  rawToken: string,
  expectedResource?: AgentResourceAudience,
): Effect.Effect<AuthenticatedAgent, AgentAuthError, Database | FeatureFlags> =>
  Effect.gen(function* () {
    if (!OAUTH_ACCESS_TOKEN_PATTERN.test(rawToken)) {
      return yield* new AgentAuthError({
        code: 'invalid_token',
        message: 'Invalid OAuth access token.',
      })
    }

    const database = yield* Database
    const featureFlags = yield* FeatureFlags
    const tokenHash = sha256Hex(rawToken)

    const { rows } = yield* database
      .raw<OAuthAccessTokenLookupRow>(
        'AgentAuth.findOAuthAccessTokenByHash',
        `SELECT t.id AS token_id, t.grant_id, t.user_id, t.access_expires_at, t.rotated_at,
                t.revoked_at AS token_revoked_at, g.scopes, g.pinned_save_id, g.resource AS grant_resource,
                g.revoked_at AS grant_revoked_at, c.revoked_at AS client_revoked_at
         FROM oauth_tokens t
         JOIN oauth_grants g ON g.id = t.grant_id
         JOIN oauth_clients c ON c.client_id = g.client_id
         WHERE t.access_token_hash = $1
         LIMIT 1`,
        [tokenHash],
      )
      .pipe(
        Effect.mapError(
          () =>
            new AgentAuthError({
              code: 'invalid_token',
              message: 'Failed to verify OAuth access token.',
            }),
        ),
      )

    const row = rows[0]
    if (!row) {
      return yield* new AgentAuthError({
        code: 'invalid_token',
        message: 'Invalid OAuth access token.',
      })
    }

    if (
      row.token_revoked_at !== null ||
      row.grant_revoked_at !== null ||
      row.client_revoked_at !== null ||
      row.rotated_at !== null
    ) {
      return yield* new AgentAuthError({
        code: 'revoked_token',
        message: 'OAuth access token has been revoked.',
      })
    }

    const nowMs = yield* Clock.currentTimeMillis
    if (row.access_expires_at.getTime() <= nowMs) {
      return yield* new AgentAuthError({
        code: 'expired_token',
        message: 'OAuth access token has expired.',
      })
    }

    if (expectedResource !== undefined) {
      const boundAudience = row.grant_resource !== null ? classifyOAuthResource(row.grant_resource) : null
      if (boundAudience !== expectedResource) {
        return yield* new AgentAuthError({
          code: 'invalid_token',
          message: 'OAuth access token is not valid for this resource.',
        })
      }
    }

    const cloudSaveEnabled = yield* featureFlags.isEnabled('cloud_save', row.user_id).pipe(
      Effect.mapError(
        () =>
          new AgentAuthError({
            code: 'cloud_save_disabled',
            message: 'Cloud save access could not be verified.',
          }),
      ),
    )

    if (!cloudSaveEnabled) {
      return yield* new AgentAuthError({
        code: 'cloud_save_disabled',
        message: 'Cloud save is disabled for this account.',
      })
    }

    // Best-effort last_used_at update on the parent OAuth grant.
    yield* database
      .raw('AgentAuth.touchOAuthGrantLastUsed', `UPDATE oauth_grants SET last_used_at = NOW() WHERE id = $1`, [
        row.grant_id,
      ])
      .pipe(Effect.ignore)

    const principal: AgentPrincipal = {
      kind: 'oauth',
      id: row.grant_id,
      userId: row.user_id,
      scopes: parseScopes(row.scopes),
      pinnedSaveId: row.pinned_save_id,
    }

    return {
      principal,
      viewer: viewerFromAgent(row.user_id),
    }
  })

export const authenticateAgentBearer = (
  rawToken: string,
  expectedResource?: AgentResourceAudience,
): Effect.Effect<AuthenticatedAgent, AgentAuthError, Database | FeatureFlags> => {
  if (rawToken.startsWith(PAT_TOKEN_PREFIX)) {
    return authenticatePat(rawToken)
  }
  if (rawToken.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) {
    return authenticateOAuthAccessToken(rawToken, expectedResource)
  }
  return Effect.fail(
    new AgentAuthError({
      code: 'invalid_token',
      message: 'Invalid bearer token.',
    }),
  )
}