import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test'

// config.ts reads the environment once, at import: every private route is reachable (the opt-in phase is open and
// server imports are on), so the account binding is what answers.
vi.hoisted(() => {
  process.env.CLOUD_SAVE_MODE = 'optin'
  process.env.CLOUD_SAVE_ALLOWLIST_EMAILS = ''
  process.env.SERVER_IMPORTS = 'on'
})

import { getOpenAPIMeta } from '@orpc/openapi'
import { ProcedureContract, type AnyContractRouter } from '@orpc/contract'
import {
  CLOUD_SAVE_EXPECTED_USER_HEADER,
  CLOUD_SAVE_NET_IMPORT_ROUTE,
  privateContractRoutes,
} from '@gekichumai/api-contract'
import { api, session, testPool } from './cloud-save-helpers'
import { cleanDatabase, setupTestServer, teardownTestServer } from './setup'

/**
 * Writes that may skip `X-DXRating-Expected-User`, each with the reason; one that names another account is still
 * refused (`checkExpectedUserWhenSent`). `sessions.revoke` only deletes the caller's own session rows, and the iOS
 * Security screen calls it without the header.
 */
const UNBOUND_WRITES = new Set(['sessions.revoke'])

/**
 * Routes that belong to no account, so the binding has nothing to check: the daily puzzle needs no session, reads no
 * account and writes nothing (`dailyPuzzle.guess` is a POST only for its body). Every caller gets the same answer, and
 * the web calls them through `dailyPuzzleApiClient`, which names no account. The Wallet card is built from the request
 * alone: it needs no session, reads no account and writes nothing.
 */
const ACCOUNTLESS_ROUTES = new Set([
  'dailyPuzzle.today',
  'dailyPuzzle.guess',
  'chartPuzzle.today',
  'chartPuzzle.guess',
  'wallet.playerCardStatus',
  'wallet.signPlayerCard',
])

/** Bodies for the writes that check the binding in their handler, after the input is parsed */
const VALID_INPUTS: Record<string, unknown> = {
  'features.optInCloudSave': { consentVersion: '2026-11-01' },
  'tokens.create': { name: 'test-token', scopes: ['scores:read'] },
  'oauth.authorizePreview': {
    clientId: 'dxr_cli_missing',
    redirectUri: 'http://127.0.0.1:41234/callback',
    responseType: 'code',
    codeChallenge: 'a'.repeat(43),
    codeChallengeMethod: 'S256',
  },
  'oauth.authorizeDecision': {
    clientId: 'dxr_cli_missing',
    redirectUri: 'http://127.0.0.1:41234/callback',
    responseType: 'code',
    codeChallenge: 'a'.repeat(43),
    codeChallengeMethod: 'S256',
    decision: 'deny',
    scopes: ['scores:read'],
  },
}

/** Query strings for the reads whose input is required: the input is parsed before the handler's binding answers */
const VALID_QUERIES: Record<string, string> = { 'tagVotes.mine': '?tagSongIds[]=1' }

interface PrivateRoute {
  name: string
  method: string
  path: string
}

const procedures = (router: AnyContractRouter, path: string[] = []): Array<[string, AnyContractRouter]> =>
  router instanceof ProcedureContract
    ? [[path.join('.'), router]]
    : Object.entries(router).flatMap(([key, value]) => procedures(value as AnyContractRouter, [...path, key]))

const contractRoutes: PrivateRoute[] = procedures(privateContractRoutes).map(([name, procedure]) => {
  const meta = getOpenAPIMeta(procedure as never)
  return { name, method: meta?.method ?? 'POST', path: meta!.path! }
})

/** Every private route, reads included: the contract's, and the NET import stream mounted beside it */
const privateRoutes: PrivateRoute[] = [
  ...contractRoutes.filter((route) => !ACCOUNTLESS_ROUTES.has(route.name)),
  { name: 'netImport', method: CLOUD_SAVE_NET_IMPORT_ROUTE.method, path: CLOUD_SAVE_NET_IMPORT_ROUTE.path },
]

const privateWrites = privateRoutes.filter((route) => route.method !== 'GET' && !UNBOUND_WRITES.has(route.name))

const send = (cookie: string, route: PrivateRoute, headers: Record<string, string>) =>
  api(
    cookie,
    route.method,
    route.path.replace(/^\/api\/v1/, '').replace(/\{[^}]+\}/g, 'dsav_bound') + (VALID_QUERIES[route.name] ?? ''),
    route.method === 'DELETE' || route.method === 'GET' ? undefined : (VALID_INPUTS[route.name] ?? {}),
    headers,
  )

describe('account binding of every private route (§10)', () => {
  const pool = testPool()

  beforeAll(async () => {
    await setupTestServer()
    await cleanDatabase()
  })
  afterAll(async () => {
    await teardownTestServer()
    await pool.end()
  })

  it('names only routes that exist among the writes allowed to skip the binding', () => {
    expect(contractRoutes.filter((route) => route.method !== 'GET').map((route) => route.name)).toEqual(
      expect.arrayContaining([...UNBOUND_WRITES]),
    )
    expect(contractRoutes.map((route) => route.name)).toEqual(expect.arrayContaining([...ACCOUNTLESS_ROUTES]))
  })

  // A read answered for another account is cached or acted on as this one's (#438 listSaves, gekichumai/meta#103
  // features): every route, reads included, refuses a request that names another account
  it.each(privateRoutes.map((route) => [route.name, route] as const))(
    '%s answers 409 ACCOUNT_MISMATCH when the header names another account',
    async (_, route) => {
      const signedIn = await session(pool, `mismatch-${route.name}@example.com`)
      const other = await session(pool, `other-mismatch-${route.name}@example.com`)

      const mismatch = await send(signedIn.cookie, route, { [CLOUD_SAVE_EXPECTED_USER_HEADER]: other.userId })
      expect(mismatch.status).toBe(409)
      expect(mismatch.body).toMatchObject({ code: 'CONFLICT', data: { reason: 'ACCOUNT_MISMATCH' } })
    },
  )

  it.each(privateWrites.map((write) => [write.name, write] as const))(
    '%s answers 400 without the header',
    async (_, write) => {
      const signedIn = await session(pool, `bound-${write.name}@example.com`)

      const missing = await send(signedIn.cookie, write, { [CLOUD_SAVE_EXPECTED_USER_HEADER]: '' })
      expect(missing.status).toBe(400)
      expect(missing.body).toMatchObject({
        code: 'BAD_REQUEST',
        message: expect.stringContaining(CLOUD_SAVE_EXPECTED_USER_HEADER),
      })
    },
  )

  // Reads keep answering without the header: iOS builds and cached web bundles that predate it still send some
  it('GET /me/features reads without the header', async () => {
    const signedIn = await session(pool, 'bound-features@example.com')

    const bound = await api(signedIn.cookie, 'GET', '/me/features', undefined, {
      [CLOUD_SAVE_EXPECTED_USER_HEADER]: signedIn.userId,
    })
    const unbound = await api(signedIn.cookie, 'GET', '/me/features')
    expect(bound.status).toBe(200)
    expect(unbound.status).toBe(200)
    expect(unbound.body).toEqual(bound.body)
  })
})