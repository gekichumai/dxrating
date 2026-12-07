import { createHash, randomBytes } from 'node:crypto'
import { AGENT_SCOPES, type AgentScope } from '@gekichumai/api-contract'
import { Clock, Effect } from 'effect'
import { Database } from '../../db/index'
import { viewerFromAgent } from '../../proofs/viewer-is'
import { FeatureFlags } from '../feature-flags'
import { AgentAuthError, type AgentPrincipal, type AuthenticatedAgent } from './principal'

export const PAT_TOKEN_PREFIX = 'dxr_pat_'
const PAT_SECRET_BYTES = 32
const PAT_TOKEN_PATTERN = /^dxr_pat_[A-Za-z0-9_-]{43}$/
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