import { AGENT_SCOPES, type AgentScope } from '@gekichumai/api-contract'
import { runMain } from '@effect/platform-node/NodeRuntime'
import { Data, Effect } from 'effect'
import { Database, DatabaseLive } from './db/index'
import {
  addAllowlistedClient,
  listOAuthClients,
  OAuthProtocolError,
  revokeOAuthClient,
} from './services/oauth-as/service'

class AllowlistCliError extends Data.TaggedError('AllowlistCliError')<{ readonly message: string }> {}

const USAGE = `Usage:
  pnpm --filter @gekichumai/backend oauth-client:allowlist add <name> <redirect_uri[,...]> [--client-uri <url>] [--confidential] [--scopes scores:read,imports:trigger,scores:write]
  pnpm --filter @gekichumai/backend oauth-client:allowlist list
  pnpm --filter @gekichumai/backend oauth-client:allowlist revoke <client_id>
In the production image: node dist/oauth-client-allowlist.js <subcommand> ...`

const VALID_SCOPES = new Set<string>(AGENT_SCOPES)

function parseAddArgs(args: readonly string[]) {
  const positionals: string[] = []
  let clientUri: string | undefined
  let confidential = false
  let scopes: AgentScope[] | undefined

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '--client-uri') {
      const value = args[++i]
      if (!value) throw new AllowlistCliError({ message: '--client-uri requires a value' })
      clientUri = value
    } else if (arg === '--confidential') {
      confidential = true
    } else if (arg === '--scopes') {
      const value = args[++i]
      if (!value) throw new AllowlistCliError({ message: '--scopes requires a comma-separated value' })
      const parsed = value
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
      if (parsed.length === 0 || parsed.some((s) => !VALID_SCOPES.has(s))) {
        throw new AllowlistCliError({ message: `Invalid --scopes value; allowed: ${AGENT_SCOPES.join(', ')}` })
      }
      scopes = parsed as AgentScope[]
    } else if (arg.startsWith('--')) {
      throw new AllowlistCliError({ message: `Unknown option: ${arg}\n${USAGE}` })
    } else {
      positionals.push(arg)
    }
  }

  const [name, rawRedirects] = positionals
  if (!name || !rawRedirects || positionals.length > 2) {
    throw new AllowlistCliError({ message: USAGE })
  }
  const redirectUris = rawRedirects
    .split(',')
    .map((u) => u.trim())
    .filter((u) => u.length > 0)
  if (redirectUris.length === 0) {
    throw new AllowlistCliError({ message: 'At least one redirect URI is required' })
  }

  return { name, redirectUris, clientUri, confidential, scopes }
}

const program = Effect.gen(function* () {
  const [command, ...rest] = process.argv.slice(2)
  const database = yield* Database

  if (command === 'add') {
    const parsed = yield* Effect.try({
      try: () => parseAddArgs(rest),
      catch: (cause) =>
        cause instanceof AllowlistCliError ? cause : new AllowlistCliError({ message: String(cause) }),
    })
    const created = yield* addAllowlistedClient(database, {
      clientName: parsed.name,
      redirectUris: parsed.redirectUris,
      clientUri: parsed.clientUri,
      confidential: parsed.confidential,
      allowedScopes: parsed.scopes,
    }).pipe(
      Effect.mapError((error) =>
        error instanceof OAuthProtocolError ? new AllowlistCliError({ message: error.errorDescription }) : error,
      ),
    )
    yield* Effect.logInfo(
      JSON.stringify(
        {
          client_id: created.clientId,
          client_name: created.clientName,
          client_uri: created.clientUri,
          redirect_uris: created.redirectUris,
          token_endpoint_auth_method: created.tokenEndpointAuthMethod,
          allowed_scopes: created.allowedScopes,
          ...(created.plaintextSecret ? { client_secret: created.plaintextSecret } : {}),
        },
        null,
        2,
      ),
    )
    return
  }

  if (command === 'list') {
    const clients = yield* listOAuthClients(database)
    yield* Effect.logInfo(JSON.stringify(clients, null, 2))
    return
  }

  if (command === 'revoke') {
    const [clientId] = rest
    if (!clientId) {
      return yield* Effect.fail(new AllowlistCliError({ message: USAGE }))
    }
    const result = yield* revokeOAuthClient(database, clientId)
    if (!result.revoked) {
      return yield* Effect.fail(new AllowlistCliError({ message: `No OAuth client found with id '${clientId}'` }))
    }
    yield* Effect.logInfo(`Revoked OAuth client ${clientId} and all of its grants/tokens.`)
    return
  }

  return yield* Effect.fail(new AllowlistCliError({ message: USAGE }))
})

// Operator CLI entry point; this layer owns its pool.
// @effect-diagnostics-next-line strictEffectProvide:off
runMain(program.pipe(Effect.provide(DatabaseLive)))