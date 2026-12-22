import { format } from 'node:util'
import { SECRET_URL_PATHS } from '@gekichumai/api-contract'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vite-plus/test'
import { app } from '../app'
import { createAuth } from '../auth'
import { AppConfig } from '../config'
import { Database } from '../db/index'
import { isCredentialPath, scrubString } from '../lib/credential-hygiene'
import { makeEvpVerifier } from '../lib/email-verification-protocol/verifier'
import { appRuntime } from '../runtime'
import { nodeEvpTransport } from '../services/email-verification-protocol'
import { Mailer } from '../services/mailer'

/**
 * Direct Hono routes that take a request body without credentials in it. Every other direct route that takes a body
 * is a credential route (`DIRECT_CREDENTIAL_ROUTES` in `src/lib/credential-hygiene.ts`): #514 shipped the NET record
 * functions and Better Auth with their bodies reaching Sentry because nobody added them to a list.
 */
const DIRECT_ROUTES_WITHOUT_CREDENTIALS = new Set([
  // Sentry envelopes of the web client, which scrubs them before sending
  'POST /api/v1/monitoring/tunnel',
  // a chart image request: song and chart ids
  'POST /functions/render-oneshot/v0',
  // MCP JSON-RPC: catalog searches and rating calculations
  'POST /mcp',
  'DELETE /mcp',
  'POST /my/mcp',
  'DELETE /my/mcp',
])

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE', 'ALL'])

/** `ALL` routes under these are middleware or the oRPC catch-all, whose credential routes come from the contract */
const isContractServed = (method: string, path: string) =>
  method === 'ALL' && (path === '/*' || path === '/api/v1' || path.startsWith('/api/v1/'))

/** A concrete path a route template matches: `/functions/fetch-net-records/v1/:region` → `.../v1/x` */
const samplePath = (template: string) => template.replace(/:[^/]+/g, 'x').replace(/\*+/g, 'x')

describe('direct routes and credentials', () => {
  it('classifies every direct route that takes a body', () => {
    const unclassified = app.routes
      .filter(({ method, path }) => BODY_METHODS.has(method) && !isContractServed(method, path))
      .map(({ method, path }) => `${method} ${path}`)
      .filter((route, index, routes) => routes.indexOf(route) === index)
      .filter((route) => {
        const path = route.slice(route.indexOf(' ') + 1)
        return !isCredentialPath(samplePath(path)) && !DIRECT_ROUTES_WITHOUT_CREDENTIALS.has(route)
      })
    expect(
      unclassified,
      'Add each route to DIRECT_CREDENTIAL_ROUTES in src/lib/credential-hygiene.ts if its request can carry a ' +
        'credential (a SEGA ID or password, a token, an OAuth code), or to DIRECT_ROUTES_WITHOUT_CREDENTIALS here',
    ).toEqual([])
  })

  it('lists only routes that exist and are not credential routes', () => {
    const routes = new Set(app.routes.map(({ method, path }) => `${method} ${path}`))
    for (const route of DIRECT_ROUTES_WITHOUT_CREDENTIALS) {
      expect(routes.has(route), route).toBe(true)
      expect(isCredentialPath(samplePath(route.slice(route.indexOf(' ') + 1))), route).toBe(false)
    }
  })
})
/** A path parameter named like a secret: `:token`, `:code`, `:otp`, `:secret`, `:key`, `:nonce` */
const SECRET_PARAMETER = /^:.*(?:token|code|otp|secret|key|nonce|password)/i

describe('paths that carry a secret', () => {
  it('lists every Better Auth or Hono route whose path parameter is a secret in SECRET_URL_PATHS', async () => {
    const auth = await appRuntime.runPromise(
      Effect.gen(function* () {
        return createAuth(yield* Database, yield* AppConfig, yield* Mailer, makeEvpVerifier(nodeEvpTransport))
      }),
    )
    const authPaths = Object.values(auth.api as Record<string, { path?: unknown }>).flatMap((endpoint) =>
      typeof endpoint?.path === 'string' ? [`/api/auth${endpoint.path}`] : [],
    )
    expect(authPaths).toContain('/api/auth/reset-password/:token')
    const secretPaths = [...authPaths, ...app.routes.map(({ path }) => path)].filter((path) =>
      path.split('/').some((segment) => SECRET_PARAMETER.test(segment)),
    )
    const listed: readonly string[] = SECRET_URL_PATHS
    expect(
      [...new Set(secretPaths)].filter((path) => !listed.includes(path)),
      'Add each path to SECRET_URL_PATHS in packages/api-contract/src/credentials.ts: its parameter is a secret, ' +
        'and every log and telemetry sink filters the paths listed there',
    ).toEqual([])
  })

  it.each(SECRET_URL_PATHS)('keeps the secret of %s out of telemetry and the request log', async (template) => {
    const secret = 'SYNTHETIC-SECRET-SEGMENT'
    const path = template.replace(/:[^/]+/g, secret)
    expect(scrubString(`GET https://miruku.dxrating.net${path}?callbackURL=x`)).not.toContain(secret)

    const logged: string[] = []
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(format(...args))),
    )
    try {
      await app.request(`${path}?callbackURL=${encodeURIComponent('http://localhost:5173/account/reset-password')}`)
      await app.request('/api/auth/ok')
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
    // the check is meaningful: the request log is on
    expect(logged.some((line) => line.includes('/api/auth/ok'))).toBe(true)
    expect(
      logged.filter((line) => line.includes(secret)),
      'the request log never prints a secret path segment',
    ).toEqual([])
  })
})