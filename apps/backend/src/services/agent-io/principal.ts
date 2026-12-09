import type { AgentScope } from '@gekichumai/api-contract'
import { Data, Effect } from 'effect'
import type { SessionViewer } from '../../proofs/viewer-is'

/**
 * Identity & authorization context for an agent caller (PAT now, OAuth 2.1 in S9).
 * Handlers receive an `AgentPrincipal` and never inspect raw bearer credentials.
 */
export interface AgentPrincipal {
  readonly kind: 'pat' | 'oauth'
  readonly id: string
  readonly userId: string
  readonly scopes: ReadonlySet<AgentScope>
  readonly pinnedSaveId: string | null
}

/**
 * Authenticated agent request context pairing the transport-agnostic `AgentPrincipal`
 * with the proven `SessionViewer` needed by upstream OAuth viewer bridges (`lxns`, `maishift`).
 */
export interface AuthenticatedAgent {
  readonly principal: AgentPrincipal
  readonly viewer: SessionViewer
}

export class AgentAuthError extends Data.TaggedError('AgentAuthError')<{
  readonly code:
    | 'missing_token'
    | 'invalid_token'
    | 'revoked_token'
    | 'expired_token'
    | 'insufficient_scope'
    | 'cloud_save_disabled'
  readonly message: string
  readonly requiredScope?: AgentScope
}> {}

export class AgentSaveError extends Data.TaggedError('AgentSaveError')<{
  readonly code: 'pinned_save_mismatch' | 'save_not_found' | 'no_saves' | 'ambiguous_save'
  readonly message: string
  readonly candidates?: readonly { id: string; name: string; region: 'jp' | 'intl' | 'cn' }[]
}> {}

export class AgentToolError extends Data.TaggedError('AgentToolError')<{
  readonly code:
    | 'invalid_input'
    | 'sheet_not_found'
    | 'feature_disabled'
    | 'provider_not_connected'
    | 'import_rate_limited'
    | 'import_busy'
    | 'import_failed'
    | 'verified_conflict'
    | 'conflict'
    | 'not_found'
    | 'capacity_exceeded'
    | 'internal'
  readonly message: string
  readonly status: 400 | 403 | 404 | 409 | 422 | 429 | 500 | 502 | 503
  readonly retryAfterSeconds?: number
  readonly data?: Record<string, unknown>
}> {}

export function hasAgentScope(principal: AgentPrincipal, scope: AgentScope): boolean {
  return principal.scopes.has(scope)
}

export function requireAgentScope(principal: AgentPrincipal, scope: AgentScope): Effect.Effect<void, AgentAuthError> {
  if (hasAgentScope(principal, scope)) {
    return Effect.void
  }
  return Effect.fail(
    new AgentAuthError({
      code: 'insufficient_scope',
      message: `Token does not grant required scope '${scope}'.`,
      requiredScope: scope,
    }),
  )
}