import {
  AGENT_SCOPES,
  type AgentScope,
  type CreatePersonalAccessTokenInput,
  type PersonalAccessTokenDTO,
} from '@gekichumai/api-contract'
import { Clock, Data, Effect } from 'effect'
import type { Database } from '../../db/index'
import { findSave, nanoid } from '../cloud-save/saves'
import { FeatureFlags } from '../feature-flags'
import { generatePatToken } from './auth'

type DatabaseService = typeof Database.Service
type FeatureFlagsService = typeof FeatureFlags.Service

const VALID_SCOPE_SET: ReadonlySet<string> = new Set(AGENT_SCOPES)

export const newPatId = () => `dpat_${nanoid()}`

export class PatPinnedSaveNotFound extends Data.TaggedError('PatPinnedSaveNotFound')<{
  readonly saveId: string
}> {}

export class PatCloudSaveUnavailable extends Data.TaggedError('PatCloudSaveUnavailable')<{
  readonly userId: string
}> {}

interface PatRow {
  id: string
  name: string
  token_prefix: string
  scopes: string[]
  pinned_save_id: string | null
  pinned_save_name: string | null
  expires_at: Date | null
  last_used_at: Date | null
  revoked_at: Date | null
  created_at: Date
}

function toPersonalAccessTokenDTO(row: PatRow): PersonalAccessTokenDTO {
  return {
    id: row.id as PersonalAccessTokenDTO['id'],
    name: row.name,
    tokenPrefix: row.token_prefix,
    scopes: row.scopes.filter((s): s is AgentScope => VALID_SCOPE_SET.has(s)),
    pinnedSaveId: row.pinned_save_id as PersonalAccessTokenDTO['pinnedSaveId'],
    pinnedSaveName: row.pinned_save_name,
    expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
    lastUsedAt: row.last_used_at ? row.last_used_at.toISOString() : null,
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  }
}

export const listPersonalAccessTokens = (database: DatabaseService, userId: string) =>
  Effect.gen(function* () {
    const { rows } = yield* database.raw<PatRow>(
      'AgentPat.list',
      `SELECT p.id, p.name, p.token_prefix, p.scopes, p.pinned_save_id,
              s.name AS pinned_save_name, p.expires_at, p.last_used_at, p.revoked_at, p.created_at
       FROM personal_access_tokens p
       LEFT JOIN score_saves s ON s.id = p.pinned_save_id AND s.deleted_at IS NULL
       WHERE p.user_id = $1
       ORDER BY p.revoked_at NULLS FIRST, p.created_at DESC, p.id DESC`,
      [userId],
    )
    return rows.map(toPersonalAccessTokenDTO)
  })

export const createPersonalAccessToken = (
  database: DatabaseService,
  featureFlags: FeatureFlagsService,
  userId: string,
  input: CreatePersonalAccessTokenInput,
) =>
  Effect.gen(function* () {
    // S1 #118 AC4: creating a PAT implicitly records Cloud Save opt-in when opt-in mode is active.
    yield* featureFlags.recordImplicitOptIn(userId, 'agent-pat-v1')
    const cloudSaveEnabled = yield* featureFlags.isEnabled('cloud_save', userId)
    if (!cloudSaveEnabled) {
      return yield* new PatCloudSaveUnavailable({ userId })
    }

    const pinnedSaveId = input.pinnedSaveId ?? null
    let pinnedSaveName: string | null = null
    if (pinnedSaveId !== null) {
      const save = yield* findSave(database, userId, pinnedSaveId).pipe(
        Effect.catchTag('CloudSaveNotFound', () => Effect.fail(new PatPinnedSaveNotFound({ saveId: pinnedSaveId }))),
      )
      pinnedSaveName = save.name
    }

    const generated = generatePatToken()
    const id = newPatId()
    const nowMs = yield* Clock.currentTimeMillis
    const expiresAt = input.expiresInDays != null ? new Date(nowMs + input.expiresInDays * 86_400_000) : null
    const scopes = [...input.scopes]

    const { rows } = yield* database.raw<Omit<PatRow, 'pinned_save_name'>>(
      'AgentPat.create',
      `INSERT INTO personal_access_tokens (
         id, user_id, name, token_prefix, token_hash, scopes, pinned_save_id, expires_at
       )
       VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8)
       RETURNING id, name, token_prefix, scopes, pinned_save_id, expires_at, last_used_at, revoked_at, created_at`,
      [id, userId, input.name.trim(), generated.tokenPrefix, generated.tokenHash, scopes, pinnedSaveId, expiresAt],
    )

    const created = rows[0]!
    return {
      token: toPersonalAccessTokenDTO({
        ...created,
        pinned_save_name: pinnedSaveName,
      }),
      plaintextToken: generated.plaintextToken,
    }
  })

export const revokePersonalAccessToken = (database: DatabaseService, userId: string, tokenId: string) =>
  Effect.gen(function* () {
    const { rows } = yield* database.raw<{ id: string }>(
      'AgentPat.revoke',
      `UPDATE personal_access_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [tokenId, userId],
    )
    return { revoked: rows.length > 0 }
  })