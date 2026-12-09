import { randomBytes, timingSafeEqual } from 'node:crypto'
import {
  AGENT_SCOPES,
  MY_MCP_PATH,
  OAUTH_REGISTER_PATH,
  OAUTH_REVOKE_PATH,
  OAUTH_TOKEN_PATH,
  type AgentScope,
  type OAuthAuthorizeDecisionDTO,
  type OAuthAuthorizeDecisionInput,
  type OAuthAuthorizePreviewDTO,
  type OAuthAuthorizePreviewInput,
  type OAuthGrantDTO,
} from '@gekichumai/api-contract'
import { Clock, Data, Effect } from 'effect'
import type { Database, DatabaseError } from '../../db/index'
import { sha256Hex } from '../agent-io/auth'
import { findSave, nanoid } from '../cloud-save/saves'
import { FeatureFlags } from '../feature-flags'
import { createRateLimiter } from '../rate-limit'
import { pkceChallengeS256 } from '../upstream-oauth/pkce'
import { redirectOriginOf, redirectUriMatchesRegistered, validateClientUri, validateRedirectUri } from './redirect-uri'
import { CANONICAL_MCP_RESOURCE, resolveOAuthResource } from './resource'

type DatabaseService = typeof Database.Service
type FeatureFlagsService = typeof FeatureFlags.Service

export const OAUTH_ACCESS_TOKEN_PREFIX = 'dxr_oat_'
export const OAUTH_REFRESH_TOKEN_PREFIX = 'dxr_ort_'
export const OAUTH_AUTH_CODE_PREFIX = 'dxr_oc_'
export const OAUTH_CLIENT_ID_PREFIX = 'dxr_cli_'
export const OAUTH_CLIENT_SECRET_PREFIX = 'dxr_cs_'

export const OAUTH_AUTH_CODE_TTL_MS = 5 * 60_000
export const OAUTH_ACCESS_TOKEN_TTL_SECONDS = 3600 // 1 hour
export const OAUTH_REFRESH_TOKEN_TTL_SECONDS = 30 * 86_400 // 30 days
export const OAUTH_ACCESS_TOKEN_TTL_MS = OAUTH_ACCESS_TOKEN_TTL_SECONDS * 1000
export const OAUTH_REFRESH_TOKEN_TTL_MS = OAUTH_REFRESH_TOKEN_TTL_SECONDS * 1000

const VALID_SCOPE_SET: ReadonlySet<string> = new Set(AGENT_SCOPES)
const PKCE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43,128}$/
const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/
const MAX_DCR_REDIRECT_URIS = 10

const dcrRateLimiter = createRateLimiter({ limit: 30, windowMs: 60 * 60_000 })

export function takeDcrRateLimit(clientIp?: string): number {
  return dcrRateLimiter.take(clientIp ?? 'unknown')
}

export class OAuthProtocolError extends Data.TaggedError('OAuthProtocolError')<{
  readonly error:
    | 'invalid_request'
    | 'invalid_client'
    | 'invalid_client_metadata'
    | 'invalid_grant'
    | 'invalid_target'
    | 'unauthorized_client'
    | 'unsupported_grant_type'
    | 'unsupported_response_type'
    | 'invalid_scope'
    | 'server_error'
  readonly errorDescription: string
  readonly status: 400 | 401 | 500
}> {}

export class OAuthRateLimitedError extends Data.TaggedError('OAuthRateLimitedError')<{
  readonly retryAfterSeconds: number
}> {}

export class OAuthCloudSaveDisabledError extends Data.TaggedError('OAuthCloudSaveDisabledError')<{
  readonly userId: string
}> {}

export class OAuthPinnedSaveNotFoundError extends Data.TaggedError('OAuthPinnedSaveNotFoundError')<{
  readonly saveId: string
}> {}

export function constantTimeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8')
  const bBuf = Buffer.from(b, 'utf8')
  return aBuf.length === bBuf.length && timingSafeEqual(aBuf, bBuf)
}

export function buildProtectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}${MY_MCP_PATH}`,
    authorization_servers: [origin],
    scopes_supported: [...AGENT_SCOPES],
    bearer_methods_supported: ['header'],
    resource_documentation: 'https://mcp.dxrating.net/',
  }
}

export function buildAuthorizationServerMetadata(origin: string, frontendUrl: string) {
  const normalizedFrontend = frontendUrl.replace(/\/$/, '')
  return {
    issuer: origin,
    authorization_endpoint: `${normalizedFrontend}/oauth/authorize`,
    token_endpoint: `${origin}${OAUTH_TOKEN_PATH}`,
    registration_endpoint: `${origin}${OAUTH_REGISTER_PATH}`,
    revocation_endpoint: `${origin}${OAUTH_REVOKE_PATH}`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    scopes_supported: [...AGENT_SCOPES],
  }
}

interface OAuthClientRow {
  client_id: string
  client_name: string
  client_uri: string | null
  redirect_uris: string[]
  registration_type: 'dcr' | 'allowlisted'
  token_endpoint_auth_method: 'none' | 'client_secret_post'
  client_secret_hash: string | null
  allowed_scopes: string[]
  revoked_at: Date | null
  created_at: Date
}

function findActiveClient(
  database: DatabaseService,
  clientId: string,
): Effect.Effect<OAuthClientRow | undefined, DatabaseError> {
  return database
    .raw<OAuthClientRow>(
      'OAuthAs.findClient',
      `SELECT client_id, client_name, client_uri, redirect_uris, registration_type,
              token_endpoint_auth_method, client_secret_hash, allowed_scopes, revoked_at, created_at
       FROM oauth_clients
       WHERE client_id = $1 AND revoked_at IS NULL
       LIMIT 1`,
      [clientId],
    )
    .pipe(Effect.map(({ rows }) => rows[0]))
}

function parseRequestedScopes(
  rawScope: string | undefined,
  allowedScopes: readonly AgentScope[],
): { ok: true; scopes: AgentScope[] } | { ok: false; description: string } {
  const allowedSet = new Set<string>(allowedScopes)
  if (!rawScope || rawScope.trim().length === 0) {
    const defaults = (['scores:read', 'imports:trigger'] as const).filter((s) => allowedSet.has(s))
    return {
      ok: true,
      scopes: defaults.length > 0 ? defaults : [...allowedScopes],
    }
  }

  const tokens = rawScope
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0)
  if (tokens.length === 0) {
    const defaults = (['scores:read', 'imports:trigger'] as const).filter((s) => allowedSet.has(s))
    return {
      ok: true,
      scopes: defaults.length > 0 ? defaults : [...allowedScopes],
    }
  }

  const unique: AgentScope[] = []
  const seen = new Set<string>()
  for (const token of tokens) {
    if (!VALID_SCOPE_SET.has(token) || !allowedSet.has(token)) {
      return { ok: false, description: `Unsupported or disallowed scope '${token}'.` }
    }
    if (!seen.has(token)) {
      seen.add(token)
      unique.push(token as AgentScope)
    }
  }
  return { ok: true, scopes: unique }
}

function parseDcrScopes(rawScope: unknown): { ok: true; scopes: AgentScope[] } | { ok: false; description: string } {
  if (rawScope === undefined) {
    return { ok: true, scopes: [...AGENT_SCOPES] }
  }
  if (typeof rawScope !== 'string') {
    return { ok: false, description: 'scope must be a space-delimited string.' }
  }
  const trimmed = rawScope.trim()
  if (!trimmed) {
    return { ok: true, scopes: [...AGENT_SCOPES] }
  }
  const tokens = trimmed.split(/\s+/)
  const unique: AgentScope[] = []
  const seen = new Set<string>()
  for (const token of tokens) {
    if (!VALID_SCOPE_SET.has(token)) {
      return { ok: false, description: `Unknown scope '${token}'.` }
    }
    if (!seen.has(token)) {
      seen.add(token)
      unique.push(token as AgentScope)
    }
  }
  return { ok: true, scopes: unique }
}

export const registerDcrClient = (
  database: DatabaseService,
  rawBody: unknown,
  clientIp?: string,
  options?: { readonly rateLimitChecked?: boolean },
) =>
  Effect.gen(function* () {
    if (!options?.rateLimitChecked) {
      const retryAfter = takeDcrRateLimit(clientIp)
      if (retryAfter > 0) {
        return yield* new OAuthRateLimitedError({ retryAfterSeconds: retryAfter })
      }
    }

    if (typeof rawBody !== 'object' || rawBody === null || Array.isArray(rawBody)) {
      return yield* new OAuthProtocolError({
        error: 'invalid_client_metadata',
        errorDescription: 'Registration body must be a JSON object.',
        status: 400,
      })
    }
    const body = rawBody as Record<string, unknown>

    if (typeof body.client_name !== 'string') {
      return yield* new OAuthProtocolError({
        error: 'invalid_client_metadata',
        errorDescription: 'client_name is required.',
        status: 400,
      })
    }
    const clientName = body.client_name.trim()
    if (clientName.length < 1 || clientName.length > 128) {
      return yield* new OAuthProtocolError({
        error: 'invalid_client_metadata',
        errorDescription: 'client_name must be between 1 and 128 characters.',
        status: 400,
      })
    }

    if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0) {
      return yield* new OAuthProtocolError({
        error: 'invalid_client_metadata',
        errorDescription: 'redirect_uris must be a non-empty array of redirect URIs.',
        status: 400,
      })
    }
    if (body.redirect_uris.length > MAX_DCR_REDIRECT_URIS) {
      return yield* new OAuthProtocolError({
        error: 'invalid_client_metadata',
        errorDescription: `At most ${MAX_DCR_REDIRECT_URIS} redirect_uris are permitted.`,
        status: 400,
      })
    }

    const redirectUris: string[] = []
    for (const uri of body.redirect_uris) {
      if (typeof uri !== 'string') {
        return yield* new OAuthProtocolError({
          error: 'invalid_client_metadata',
          errorDescription: 'Each redirect_uri must be a string.',
          status: 400,
        })
      }
      const check = validateRedirectUri(uri)
      if (!check.ok) {
        return yield* new OAuthProtocolError({
          error: 'invalid_client_metadata',
          errorDescription: check.reason,
          status: 400,
        })
      }
      if (!redirectUris.includes(uri)) {
        redirectUris.push(uri)
      }
    }

    let clientUri: string | null = null
    if (body.client_uri !== undefined && body.client_uri !== null) {
      if (typeof body.client_uri !== 'string') {
        return yield* new OAuthProtocolError({
          error: 'invalid_client_metadata',
          errorDescription: 'client_uri must be a string URL.',
          status: 400,
        })
      }
      const trimmedClientUri = body.client_uri.trim()
      if (trimmedClientUri.length > 0) {
        const uriCheck = validateClientUri(trimmedClientUri)
        if (!uriCheck.ok) {
          return yield* new OAuthProtocolError({
            error: 'invalid_client_metadata',
            errorDescription: uriCheck.reason,
            status: 400,
          })
        }
        clientUri = trimmedClientUri
      }
    }

    const authMethod = body.token_endpoint_auth_method ?? 'none'
    if (authMethod !== 'none') {
      return yield* new OAuthProtocolError({
        error: 'invalid_client_metadata',
        errorDescription: "Dynamic client registration only accepts token_endpoint_auth_method 'none'.",
        status: 400,
      })
    }

    if (body.grant_types !== undefined) {
      if (
        !Array.isArray(body.grant_types) ||
        body.grant_types.length === 0 ||
        !body.grant_types.every((g) => g === 'authorization_code' || g === 'refresh_token') ||
        !body.grant_types.includes('authorization_code')
      ) {
        return yield* new OAuthProtocolError({
          error: 'invalid_client_metadata',
          errorDescription: 'grant_types must include authorization_code and only supported OAuth 2.1 grants.',
          status: 400,
        })
      }
    }

    if (body.response_types !== undefined) {
      if (
        !Array.isArray(body.response_types) ||
        body.response_types.length === 0 ||
        !body.response_types.every((r) => r === 'code')
      ) {
        return yield* new OAuthProtocolError({
          error: 'invalid_client_metadata',
          errorDescription: "response_types must only contain 'code'.",
          status: 400,
        })
      }
    }

    const parsedScopes = parseDcrScopes(body.scope)
    if (!parsedScopes.ok) {
      return yield* new OAuthProtocolError({
        error: 'invalid_client_metadata',
        errorDescription: parsedScopes.description,
        status: 400,
      })
    }

    const clientId = `${OAUTH_CLIENT_ID_PREFIX}${nanoid()}`
    const ipHash = clientIp ? sha256Hex(clientIp) : null

    const { rows } = yield* database.raw<{ client_id: string; created_at: Date }>(
      'OAuthAs.registerDcrClient',
      `INSERT INTO oauth_clients (
         client_id, client_name, client_uri, redirect_uris, registration_type,
         token_endpoint_auth_method, client_secret_hash, allowed_scopes, registered_by_ip_hash
       )
       VALUES ($1, $2, $3, $4::text[], 'dcr', 'none', NULL, $5::text[], $6)
       RETURNING client_id, created_at`,
      [clientId, clientName, clientUri, redirectUris, parsedScopes.scopes, ipHash],
    )

    const created = rows[0]!
    return {
      client_id: created.client_id,
      client_id_issued_at: Math.floor(created.created_at.getTime() / 1000),
      client_name: clientName,
      redirect_uris: redirectUris,
      ...(clientUri !== null ? { client_uri: clientUri } : {}),
      grant_types: ['authorization_code', 'refresh_token'] as const,
      response_types: ['code'] as const,
      token_endpoint_auth_method: 'none' as const,
      scope: parsedScopes.scopes.join(' '),
    }
  })

function validateAuthorizeParams(
  database: DatabaseService,
  input: {
    clientId: string
    redirectUri: string
    responseType: string
    codeChallenge: string
    codeChallengeMethod: string
    scope?: string
    resource?: string
  },
  extraResourceOrigins: readonly (string | undefined)[] = [],
) {
  return Effect.gen(function* () {
    if (input.responseType !== 'code') {
      return yield* new OAuthProtocolError({
        error: 'unsupported_response_type',
        errorDescription: "Only response_type 'code' is supported.",
        status: 400,
      })
    }
    if (input.codeChallengeMethod !== 'S256') {
      return yield* new OAuthProtocolError({
        error: 'invalid_request',
        errorDescription: "PKCE code_challenge_method 'S256' is required.",
        status: 400,
      })
    }
    if (!PKCE_CHALLENGE_PATTERN.test(input.codeChallenge)) {
      return yield* new OAuthProtocolError({
        error: 'invalid_request',
        errorDescription: 'Invalid PKCE code_challenge.',
        status: 400,
      })
    }
    let normalizedResource: string | null = null
    if (input.resource !== undefined && input.resource.trim().length > 0) {
      const resourceCheck = resolveOAuthResource(input.resource.trim(), extraResourceOrigins)
      if (!resourceCheck.ok) {
        return yield* new OAuthProtocolError({
          error: 'invalid_target',
          errorDescription: resourceCheck.reason,
          status: 400,
        })
      }
      normalizedResource = resourceCheck.normalizedUrl
    }

    const client = yield* findActiveClient(database, input.clientId)
    if (!client) {
      return yield* new OAuthProtocolError({
        error: 'unauthorized_client',
        errorDescription: 'Unknown or revoked OAuth client.',
        status: 400,
      })
    }

    const uriCheck = validateRedirectUri(input.redirectUri)
    if (!uriCheck.ok || !redirectUriMatchesRegistered(client.redirect_uris, input.redirectUri)) {
      return yield* new OAuthProtocolError({
        error: 'invalid_request',
        errorDescription: 'redirect_uri is not registered for this client.',
        status: 400,
      })
    }

    const allowedScopes = client.allowed_scopes.filter((s): s is AgentScope => VALID_SCOPE_SET.has(s))
    const parsedScopes = parseRequestedScopes(input.scope, allowedScopes)
    if (!parsedScopes.ok) {
      return yield* new OAuthProtocolError({
        error: 'invalid_scope',
        errorDescription: parsedScopes.description,
        status: 400,
      })
    }

    return {
      client,
      allowedScopes,
      requestedScopes: parsedScopes.scopes,
      redirectOrigin: redirectOriginOf(input.redirectUri),
      normalizedResource,
    }
  })
}

export const authorizePreview = (
  database: DatabaseService,
  featureFlags: FeatureFlagsService,
  userId: string,
  input: OAuthAuthorizePreviewInput,
  extraResourceOrigins: readonly (string | undefined)[] = [],
): Effect.Effect<OAuthAuthorizePreviewDTO, OAuthProtocolError | DatabaseError> =>
  Effect.gen(function* () {
    const validated = yield* validateAuthorizeParams(database, input, extraResourceOrigins)
    const cloudSaveEnabled = yield* featureFlags.isEnabled('cloud_save', userId).pipe(Effect.orElseSucceed(() => false))

    return {
      client: {
        clientId: validated.client.client_id,
        clientName: validated.client.client_name,
        clientUri: validated.client.client_uri,
        registrationType: validated.client.registration_type,
        redirectUri: input.redirectUri,
        redirectOrigin: validated.redirectOrigin,
      },
      allowedScopes: validated.allowedScopes,
      requestedScopes: validated.requestedScopes,
      cloudSaveEnabled,
    }
  })

function buildRedirectWithParams(baseUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(baseUri)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, value)
    }
  }
  return url.toString()
}

export const authorizeDecision = (
  database: DatabaseService,
  featureFlags: FeatureFlagsService,
  userId: string,
  input: OAuthAuthorizeDecisionInput,
  extraResourceOrigins: readonly (string | undefined)[] = [],
): Effect.Effect<
  OAuthAuthorizeDecisionDTO,
  OAuthProtocolError | OAuthCloudSaveDisabledError | OAuthPinnedSaveNotFoundError | DatabaseError
> =>
  Effect.gen(function* () {
    const validated = yield* validateAuthorizeParams(
      database,
      {
        clientId: input.clientId,
        redirectUri: input.redirectUri,
        responseType: input.responseType,
        codeChallenge: input.codeChallenge,
        codeChallengeMethod: input.codeChallengeMethod,
        resource: input.resource,
      },
      extraResourceOrigins,
    )

    if (input.decision === 'deny') {
      return {
        redirectUrl: buildRedirectWithParams(input.redirectUri, {
          error: 'access_denied',
          state: input.state,
        }),
      }
    }

    if (input.scopes.length === 0) {
      return yield* new OAuthProtocolError({
        error: 'invalid_scope',
        errorDescription: 'At least one scope must be approved.',
        status: 400,
      })
    }

    const allowedSet = new Set(validated.allowedScopes)
    for (const scope of input.scopes) {
      if (!allowedSet.has(scope)) {
        return yield* new OAuthProtocolError({
          error: 'invalid_scope',
          errorDescription: `Scope '${scope}' is not permitted for this client.`,
          status: 400,
        })
      }
    }

    // S1 #118 AC4: approving an OAuth agent grant implicitly records Cloud Save opt-in when opt-in mode is active.
    yield* featureFlags
      .recordImplicitOptIn(userId, 'agent-oauth-v1')
      .pipe(Effect.catch((cause) => Effect.logWarning('OAuth implicit cloud_save opt-in failed', cause)))

    const cloudSaveEnabled = yield* featureFlags.isEnabled('cloud_save', userId).pipe(Effect.orElseSucceed(() => false))
    if (!cloudSaveEnabled) {
      return yield* new OAuthCloudSaveDisabledError({ userId })
    }

    const pinnedSaveId = input.pinnedSaveId ?? null
    if (pinnedSaveId !== null) {
      yield* findSave(database, userId, pinnedSaveId).pipe(
        Effect.catchTag('CloudSaveNotFound', () =>
          Effect.fail(new OAuthPinnedSaveNotFoundError({ saveId: pinnedSaveId })),
        ),
      )
    }

    const rawCode = `${OAUTH_AUTH_CODE_PREFIX}${randomBytes(32).toString('base64url')}`
    const codeHash = sha256Hex(rawCode)
    const nowMs = yield* Clock.currentTimeMillis
    const expiresAt = new Date(nowMs + OAUTH_AUTH_CODE_TTL_MS)

    yield* database.raw(
      'OAuthAs.createAuthCode',
      `INSERT INTO oauth_authorization_codes (
         code_hash, client_id, user_id, redirect_uri, scopes, pinned_save_id,
         code_challenge, code_challenge_method, resource, expires_at
       )
       VALUES ($1, $2, $3, $4, $5::text[], $6, $7, 'S256', $8, $9)`,
      [
        codeHash,
        validated.client.client_id,
        userId,
        input.redirectUri,
        [...input.scopes],
        pinnedSaveId,
        input.codeChallenge,
        validated.normalizedResource,
        expiresAt,
      ],
    )

    return {
      redirectUrl: buildRedirectWithParams(input.redirectUri, {
        code: rawCode,
        state: input.state,
      }),
    }
  })

function authenticateOAuthClient(
  database: DatabaseService,
  clientId: string | undefined,
  clientSecret: string | undefined,
): Effect.Effect<OAuthClientRow, OAuthProtocolError | DatabaseError> {
  return Effect.gen(function* () {
    if (!clientId) {
      return yield* new OAuthProtocolError({
        error: 'invalid_client',
        errorDescription: 'client_id is required.',
        status: 401,
      })
    }
    const client = yield* findActiveClient(database, clientId)
    if (!client) {
      return yield* new OAuthProtocolError({
        error: 'invalid_client',
        errorDescription: 'Invalid or revoked client_id.',
        status: 401,
      })
    }
    if (client.token_endpoint_auth_method === 'client_secret_post') {
      if (!clientSecret || !client.client_secret_hash) {
        return yield* new OAuthProtocolError({
          error: 'invalid_client',
          errorDescription: 'client_secret is required.',
          status: 401,
        })
      }
      const presentedHash = sha256Hex(clientSecret)
      if (!constantTimeEqual(presentedHash, client.client_secret_hash)) {
        return yield* new OAuthProtocolError({
          error: 'invalid_client',
          errorDescription: 'Invalid client credentials.',
          status: 401,
        })
      }
    }
    return client
  })
}

export interface TokenEndpointParams {
  readonly grant_type?: string
  readonly code?: string
  readonly redirect_uri?: string
  readonly client_id?: string
  readonly client_secret?: string
  readonly code_verifier?: string
  readonly refresh_token?: string
  readonly resource?: string
}

export interface TokenEndpointResponse {
  readonly access_token: string
  readonly token_type: 'Bearer'
  readonly expires_in: number
  readonly refresh_token: string
  readonly scope: string
}

interface AuthCodeRow {
  client_id: string
  user_id: string
  redirect_uri: string
  scopes: string[]
  pinned_save_id: string | null
  code_challenge: string
  code_challenge_method: string
  resource: string | null
}

interface RefreshTokenLockRow {
  id: string
  grant_id: string
  user_id: string
  refresh_expires_at: Date
  rotated_at: Date | null
  revoked_at: Date | null
  client_id: string
  scopes: string[]
  grant_resource: string | null
  grant_revoked_at: Date | null
}

function generateOAuthTokenPair() {
  const accessToken = `${OAUTH_ACCESS_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
  const refreshToken = `${OAUTH_REFRESH_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
  return {
    tokenId: `dtok_${nanoid()}`,
    accessToken,
    refreshToken,
    accessTokenHash: sha256Hex(accessToken),
    refreshTokenHash: sha256Hex(refreshToken),
  }
}

export const exchangeToken = (
  database: DatabaseService,
  featureFlags: FeatureFlagsService,
  params: TokenEndpointParams,
  extraResourceOrigins: readonly (string | undefined)[] = [],
): Effect.Effect<TokenEndpointResponse, OAuthProtocolError | DatabaseError> =>
  Effect.gen(function* () {
    const client = yield* authenticateOAuthClient(database, params.client_id, params.client_secret)

    let requestedResource: string | null = null
    if (params.resource !== undefined && params.resource.trim().length > 0) {
      const resourceCheck = resolveOAuthResource(params.resource.trim(), extraResourceOrigins)
      if (!resourceCheck.ok) {
        return yield* new OAuthProtocolError({
          error: 'invalid_target',
          errorDescription: resourceCheck.reason,
          status: 400,
        })
      }
      requestedResource = resourceCheck.normalizedUrl
    }

    if (params.grant_type === 'authorization_code') {
      const { code, redirect_uri: redirectUri, code_verifier: codeVerifier } = params
      if (!code || !redirectUri || !codeVerifier) {
        return yield* new OAuthProtocolError({
          error: 'invalid_request',
          errorDescription: 'code, redirect_uri, and code_verifier are required.',
          status: 400,
        })
      }
      if (!PKCE_VERIFIER_PATTERN.test(codeVerifier)) {
        return yield* new OAuthProtocolError({
          error: 'invalid_grant',
          errorDescription: 'Invalid PKCE code_verifier format.',
          status: 400,
        })
      }

      const codeHash = sha256Hex(code)
      const nowMs = yield* Clock.currentTimeMillis
      const accessExpiresAt = new Date(nowMs + OAUTH_ACCESS_TOKEN_TTL_MS)
      const refreshExpiresAt = new Date(nowMs + OAUTH_REFRESH_TOKEN_TTL_MS)

      // Check cloud_save eligibility before consuming the single-use code so a disabled/failed flag check leaves it intact.
      const { rows: preRows } = yield* database.raw<{
        user_id: string
        consumed_at: Date | null
        expires_at: Date
      }>(
        'OAuthAs.peekAuthCode',
        `SELECT user_id, consumed_at, expires_at
         FROM oauth_authorization_codes
         WHERE code_hash = $1
         LIMIT 1`,
        [codeHash],
      )
      const preCode = preRows[0]
      if (preCode && preCode.consumed_at === null && preCode.expires_at.getTime() > nowMs) {
        const cloudSaveEnabled = yield* featureFlags
          .isEnabled('cloud_save', preCode.user_id)
          .pipe(Effect.orElseSucceed(() => false))
        if (!cloudSaveEnabled) {
          return yield* new OAuthProtocolError({
            error: 'invalid_grant',
            errorDescription: 'Cloud save is disabled for this account.',
            status: 400,
          })
        }
      }

      // Persist code consumption + grant/token issuance atomically even if the HTTP client disconnects mid-flight.
      const txOutcome = yield* Effect.uninterruptible(
        database.transaction(() =>
          Effect.gen(function* () {
            const { rows } = yield* database.raw<AuthCodeRow>(
              'OAuthAs.consumeAuthCode',
              `UPDATE oauth_authorization_codes
               SET consumed_at = NOW()
               WHERE code_hash = $1 AND consumed_at IS NULL AND expires_at > NOW()
               RETURNING client_id, user_id, redirect_uri, scopes, pinned_save_id,
                         code_challenge, code_challenge_method, resource`,
              [codeHash],
            )
            const authCode = rows[0]
            if (!authCode) {
              return {
                ok: false as const,
                error: new OAuthProtocolError({
                  error: 'invalid_grant',
                  errorDescription: 'Authorization code is invalid, expired, or already used.',
                  status: 400,
                }),
              }
            }

            if (authCode.client_id !== client.client_id || authCode.redirect_uri !== redirectUri) {
              return {
                ok: false as const,
                error: new OAuthProtocolError({
                  error: 'invalid_grant',
                  errorDescription: 'Authorization code does not match client_id or redirect_uri.',
                  status: 400,
                }),
              }
            }

            if (authCode.resource !== null && requestedResource !== null && authCode.resource !== requestedResource) {
              return {
                ok: false as const,
                error: new OAuthProtocolError({
                  error: 'invalid_target',
                  errorDescription: 'Requested resource does not match authorized resource.',
                  status: 400,
                }),
              }
            }

            const expectedChallenge = pkceChallengeS256(codeVerifier)
            if (!constantTimeEqual(expectedChallenge, authCode.code_challenge)) {
              return {
                ok: false as const,
                error: new OAuthProtocolError({
                  error: 'invalid_grant',
                  errorDescription: 'PKCE code_verifier failed verification.',
                  status: 400,
                }),
              }
            }

            const grantResource = authCode.resource ?? requestedResource ?? CANONICAL_MCP_RESOURCE
            const grantId = `dgrt_${nanoid()}`
            const pair = generateOAuthTokenPair()

            yield* database.raw(
              'OAuthAs.insertGrant',
              `INSERT INTO oauth_grants (id, user_id, client_id, scopes, pinned_save_id, resource, last_used_at)
               VALUES ($1, $2, $3, $4::text[], $5, $6, NOW())`,
              [grantId, authCode.user_id, client.client_id, authCode.scopes, authCode.pinned_save_id, grantResource],
            )

            yield* database.raw(
              'OAuthAs.insertTokenFromCode',
              `INSERT INTO oauth_tokens (
                 id, grant_id, user_id, access_token_hash, refresh_token_hash,
                 access_expires_at, refresh_expires_at
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [
                pair.tokenId,
                grantId,
                authCode.user_id,
                pair.accessTokenHash,
                pair.refreshTokenHash,
                accessExpiresAt,
                refreshExpiresAt,
              ],
            )

            return {
              ok: true as const,
              response: {
                access_token: pair.accessToken,
                token_type: 'Bearer' as const,
                expires_in: OAUTH_ACCESS_TOKEN_TTL_SECONDS,
                refresh_token: pair.refreshToken,
                scope: authCode.scopes.join(' '),
              },
            }
          }),
        ),
      )

      if (!txOutcome.ok) {
        return yield* txOutcome.error
      }

      return txOutcome.response
    }

    if (params.grant_type === 'refresh_token') {
      const refreshToken = params.refresh_token
      if (!refreshToken) {
        return yield* new OAuthProtocolError({
          error: 'invalid_request',
          errorDescription: 'refresh_token is required.',
          status: 400,
        })
      }

      const refreshHash = sha256Hex(refreshToken)
      const nowMs = yield* Clock.currentTimeMillis
      const accessExpiresAt = new Date(nowMs + OAUTH_ACCESS_TOKEN_TTL_MS)
      const refreshExpiresAt = new Date(nowMs + OAUTH_REFRESH_TOKEN_TTL_MS)

      // Check cloud_save eligibility before rotating so a disabled/failed flag check preserves the refresh token.
      // Replayed (already rotated) tokens bypass this pre-check so the transaction still revokes the compromised grant.
      const { rows: preRefreshRows } = yield* database.raw<{
        user_id: string
        rotated_at: Date | null
        revoked_at: Date | null
        grant_revoked_at: Date | null
      }>(
        'OAuthAs.peekRefreshToken',
        `SELECT t.user_id, t.rotated_at, t.revoked_at, g.revoked_at AS grant_revoked_at
         FROM oauth_tokens t
         JOIN oauth_grants g ON g.id = t.grant_id
         WHERE t.refresh_token_hash = $1
         LIMIT 1`,
        [refreshHash],
      )
      const preRefresh = preRefreshRows[0]
      if (
        preRefresh &&
        preRefresh.rotated_at === null &&
        preRefresh.revoked_at === null &&
        preRefresh.grant_revoked_at === null
      ) {
        const cloudSaveEnabled = yield* featureFlags
          .isEnabled('cloud_save', preRefresh.user_id)
          .pipe(Effect.orElseSucceed(() => false))
        if (!cloudSaveEnabled) {
          return yield* new OAuthProtocolError({
            error: 'invalid_grant',
            errorDescription: 'Cloud save is disabled for this account.',
            status: 400,
          })
        }
      }

      // Serialized via FOR UPDATE and kept uninterruptible so replay detection and rotation commit cleanly.
      const txOutcome = yield* Effect.uninterruptible(
        database.transaction(() =>
          Effect.gen(function* () {
            const { rows } = yield* database.raw<RefreshTokenLockRow>(
              'OAuthAs.lockRefreshToken',
              `SELECT t.id, t.grant_id, t.user_id, t.refresh_expires_at, t.rotated_at, t.revoked_at,
                      g.client_id, g.scopes, g.resource AS grant_resource, g.revoked_at AS grant_revoked_at
               FROM oauth_tokens t
               JOIN oauth_grants g ON g.id = t.grant_id
               WHERE t.refresh_token_hash = $1
               FOR UPDATE OF t, g`,
              [refreshHash],
            )
            const locked = rows[0]
            if (!locked) {
              return {
                ok: false as const,
                error: new OAuthProtocolError({
                  error: 'invalid_grant',
                  errorDescription: 'Refresh token is invalid.',
                  status: 400,
                }),
              }
            }

            if (locked.client_id !== client.client_id) {
              return {
                ok: false as const,
                error: new OAuthProtocolError({
                  error: 'invalid_grant',
                  errorDescription: 'Refresh token does not belong to this client.',
                  status: 400,
                }),
              }
            }

            // Refresh token replay protection: revoke the entire grant and every token under it.
            if (locked.rotated_at !== null) {
              yield* database.raw(
                'OAuthAs.revokeReplayedGrant',
                `UPDATE oauth_grants SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = $1`,
                [locked.grant_id],
              )
              yield* database.raw(
                'OAuthAs.revokeReplayedGrantTokens',
                `UPDATE oauth_tokens SET revoked_at = COALESCE(revoked_at, NOW()) WHERE grant_id = $1`,
                [locked.grant_id],
              )
              return {
                ok: false as const,
                error: new OAuthProtocolError({
                  error: 'invalid_grant',
                  errorDescription: 'Refresh token reuse detected; grant has been revoked.',
                  status: 400,
                }),
              }
            }

            if (locked.revoked_at !== null || locked.grant_revoked_at !== null) {
              return {
                ok: false as const,
                error: new OAuthProtocolError({
                  error: 'invalid_grant',
                  errorDescription: 'Grant or token has been revoked.',
                  status: 400,
                }),
              }
            }

            if (locked.refresh_expires_at.getTime() <= nowMs) {
              return {
                ok: false as const,
                error: new OAuthProtocolError({
                  error: 'invalid_grant',
                  errorDescription: 'Refresh token has expired.',
                  status: 400,
                }),
              }
            }

            if (locked.grant_resource === null) {
              return {
                ok: false as const,
                error: new OAuthProtocolError({
                  error: 'invalid_grant',
                  errorDescription: 'Grant has no bound resource.',
                  status: 400,
                }),
              }
            }

            if (requestedResource !== null && requestedResource !== locked.grant_resource) {
              return {
                ok: false as const,
                error: new OAuthProtocolError({
                  error: 'invalid_target',
                  errorDescription: 'Requested resource does not match grant resource.',
                  status: 400,
                }),
              }
            }

            const pair = generateOAuthTokenPair()

            yield* database.raw(
              'OAuthAs.markTokenRotated',
              `UPDATE oauth_tokens SET rotated_at = NOW() WHERE id = $1`,
              [locked.id],
            )

            yield* database.raw(
              'OAuthAs.insertRotatedToken',
              `INSERT INTO oauth_tokens (
                 id, grant_id, user_id, access_token_hash, refresh_token_hash,
                 access_expires_at, refresh_expires_at
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [
                pair.tokenId,
                locked.grant_id,
                locked.user_id,
                pair.accessTokenHash,
                pair.refreshTokenHash,
                accessExpiresAt,
                refreshExpiresAt,
              ],
            )

            yield* database.raw(
              'OAuthAs.touchGrantLastUsed',
              `UPDATE oauth_grants SET last_used_at = NOW() WHERE id = $1`,
              [locked.grant_id],
            )

            return {
              ok: true as const,
              response: {
                access_token: pair.accessToken,
                token_type: 'Bearer' as const,
                expires_in: OAUTH_ACCESS_TOKEN_TTL_SECONDS,
                refresh_token: pair.refreshToken,
                scope: locked.scopes.join(' '),
              },
            }
          }),
        ),
      )

      if (!txOutcome.ok) {
        return yield* txOutcome.error
      }

      return txOutcome.response
    }

    return yield* new OAuthProtocolError({
      error: 'unsupported_grant_type',
      errorDescription: `Unsupported grant_type '${params.grant_type ?? ''}'.`,
      status: 400,
    })
  })

export const revokeToken = (
  database: DatabaseService,
  params: { readonly token?: string; readonly client_id?: string; readonly client_secret?: string },
): Effect.Effect<void, OAuthProtocolError | DatabaseError> =>
  Effect.gen(function* () {
    const client = yield* authenticateOAuthClient(database, params.client_id, params.client_secret)
    if (!params.token) {
      return yield* new OAuthProtocolError({
        error: 'invalid_request',
        errorDescription: 'token is required.',
        status: 400,
      })
    }
    const tokenHash = sha256Hex(params.token)
    yield* Effect.uninterruptible(
      database.transaction(() =>
        Effect.gen(function* () {
          const { rows } = yield* database.raw<{ grant_id: string }>(
            'OAuthAs.findGrantForRevoke',
            `SELECT t.grant_id
             FROM oauth_tokens t
             JOIN oauth_grants g ON g.id = t.grant_id
             WHERE (t.access_token_hash = $1 OR t.refresh_token_hash = $1)
               AND g.client_id = $2
             LIMIT 1`,
            [tokenHash, client.client_id],
          )
          const grantId = rows[0]?.grant_id
          if (!grantId) return
          yield* database.raw(
            'OAuthAs.revokeGrantByToken',
            `UPDATE oauth_grants SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = $1`,
            [grantId],
          )
          yield* database.raw(
            'OAuthAs.revokeGrantTokensByToken',
            `UPDATE oauth_tokens SET revoked_at = COALESCE(revoked_at, NOW()) WHERE grant_id = $1`,
            [grantId],
          )
        }),
      ),
    )
  })

interface OAuthGrantRow {
  id: string
  client_id: string
  client_name: string
  client_uri: string | null
  registration_type: 'dcr' | 'allowlisted'
  scopes: string[]
  pinned_save_id: string | null
  pinned_save_name: string | null
  created_at: Date
  last_used_at: Date | null
  revoked_at: Date | null
}

function toOAuthGrantDTO(row: OAuthGrantRow): OAuthGrantDTO {
  return {
    id: row.id as OAuthGrantDTO['id'],
    clientId: row.client_id,
    clientName: row.client_name,
    clientUri: row.client_uri,
    registrationType: row.registration_type,
    scopes: row.scopes.filter((s): s is AgentScope => VALID_SCOPE_SET.has(s)),
    pinnedSaveId: row.pinned_save_id as OAuthGrantDTO['pinnedSaveId'],
    pinnedSaveName: row.pinned_save_name,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at ? row.last_used_at.toISOString() : null,
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
  }
}

export const listOAuthGrants = (database: DatabaseService, userId: string) =>
  Effect.gen(function* () {
    const { rows } = yield* database.raw<OAuthGrantRow>(
      'OAuthAs.listGrants',
      `SELECT g.id, g.client_id, c.client_name, c.client_uri, c.registration_type,
              g.scopes, g.pinned_save_id, s.name AS pinned_save_name,
              g.created_at, g.last_used_at, g.revoked_at
       FROM oauth_grants g
       JOIN oauth_clients c ON c.client_id = g.client_id
       LEFT JOIN score_saves s ON s.id = g.pinned_save_id AND s.deleted_at IS NULL
       WHERE g.user_id = $1
       ORDER BY g.revoked_at NULLS FIRST, g.created_at DESC, g.id DESC`,
      [userId],
    )
    return rows.map(toOAuthGrantDTO)
  })

export const revokeOAuthGrant = (database: DatabaseService, userId: string, grantId: string) =>
  database.transaction(() =>
    Effect.gen(function* () {
      const { rows } = yield* database.raw<{ id: string }>(
        'OAuthAs.revokeGrant',
        `UPDATE oauth_grants
         SET revoked_at = COALESCE(revoked_at, NOW())
         WHERE id = $1 AND user_id = $2
         RETURNING id`,
        [grantId, userId],
      )
      if (rows.length === 0) {
        return { revoked: false }
      }
      yield* database.raw(
        'OAuthAs.revokeGrantTokens',
        `UPDATE oauth_tokens
         SET revoked_at = COALESCE(revoked_at, NOW())
         WHERE grant_id = $1 AND user_id = $2`,
        [grantId, userId],
      )
      return { revoked: true }
    }),
  )

// --- Operator Allowlist CLI Helpers ---

export interface AllowlistClientInput {
  readonly clientName: string
  readonly redirectUris: readonly string[]
  readonly clientUri?: string | null
  readonly confidential?: boolean
  readonly allowedScopes?: readonly AgentScope[]
}

export const addAllowlistedClient = (database: DatabaseService, input: AllowlistClientInput) =>
  Effect.gen(function* () {
    const clientName = input.clientName.trim()
    if (clientName.length < 1 || clientName.length > 128) {
      return yield* new OAuthProtocolError({
        error: 'invalid_client_metadata',
        errorDescription: 'clientName must be 1..128 characters.',
        status: 400,
      })
    }
    if (input.redirectUris.length === 0) {
      return yield* new OAuthProtocolError({
        error: 'invalid_client_metadata',
        errorDescription: 'At least one redirect URI is required.',
        status: 400,
      })
    }
    for (const uri of input.redirectUris) {
      const check = validateRedirectUri(uri)
      if (!check.ok) {
        return yield* new OAuthProtocolError({
          error: 'invalid_client_metadata',
          errorDescription: check.reason,
          status: 400,
        })
      }
    }
    let clientUri: string | null = null
    if (input.clientUri) {
      const check = validateClientUri(input.clientUri)
      if (!check.ok) {
        return yield* new OAuthProtocolError({
          error: 'invalid_client_metadata',
          errorDescription: check.reason,
          status: 400,
        })
      }
      clientUri = input.clientUri.trim()
    }
    const scopes: AgentScope[] =
      input.allowedScopes && input.allowedScopes.length > 0 ? [...new Set(input.allowedScopes)] : [...AGENT_SCOPES]

    const clientId = `${OAUTH_CLIENT_ID_PREFIX}${nanoid()}`
    const confidential = input.confidential === true
    const plaintextSecret = confidential
      ? `${OAUTH_CLIENT_SECRET_PREFIX}${randomBytes(32).toString('base64url')}`
      : null
    const secretHash = plaintextSecret ? sha256Hex(plaintextSecret) : null
    const authMethod = confidential ? 'client_secret_post' : 'none'

    yield* database.raw(
      'OAuthAs.addAllowlistedClient',
      `INSERT INTO oauth_clients (
         client_id, client_name, client_uri, redirect_uris, registration_type,
         token_endpoint_auth_method, client_secret_hash, allowed_scopes
       )
       VALUES ($1, $2, $3, $4::text[], 'allowlisted', $5, $6, $7::text[])`,
      [clientId, clientName, clientUri, [...input.redirectUris], authMethod, secretHash, scopes],
    )

    return {
      clientId,
      clientName,
      clientUri,
      redirectUris: [...input.redirectUris],
      tokenEndpointAuthMethod: authMethod,
      allowedScopes: scopes,
      plaintextSecret,
    }
  })

export const listOAuthClients = (database: DatabaseService) =>
  database
    .raw<Omit<OAuthClientRow, 'client_secret_hash'>>(
      'OAuthAs.listClients',
      `SELECT client_id, client_name, client_uri, redirect_uris, registration_type,
              token_endpoint_auth_method, allowed_scopes, revoked_at, created_at
       FROM oauth_clients
       ORDER BY revoked_at NULLS FIRST, created_at DESC`,
    )
    .pipe(Effect.map(({ rows }) => rows))

export const revokeOAuthClient = (database: DatabaseService, clientId: string) =>
  database.transaction(() =>
    Effect.gen(function* () {
      const { rows } = yield* database.raw<{ client_id: string }>(
        'OAuthAs.revokeClient',
        `UPDATE oauth_clients
         SET revoked_at = COALESCE(revoked_at, NOW())
         WHERE client_id = $1
         RETURNING client_id`,
        [clientId],
      )
      if (rows.length === 0) return { revoked: false }
      yield* database.raw(
        'OAuthAs.revokeClientGrants',
        `UPDATE oauth_grants
         SET revoked_at = COALESCE(revoked_at, NOW())
         WHERE client_id = $1`,
        [clientId],
      )
      yield* database.raw(
        'OAuthAs.revokeClientTokens',
        `UPDATE oauth_tokens t
         SET revoked_at = COALESCE(t.revoked_at, NOW())
         FROM oauth_grants g
         WHERE t.grant_id = g.id AND g.client_id = $1`,
        [clientId],
      )
      return { revoked: true }
    }),
  )