import { z } from 'zod'

/** Scopes granted to a Personal Access Token or future OAuth 2.1 agent token (gekichumai/meta#125) */
export const AGENT_SCOPES = ['scores:read', 'imports:trigger', 'scores:write'] as const
export type AgentScope = (typeof AGENT_SCOPES)[number]

export const AgentScopeSchema = z.enum(AGENT_SCOPES)