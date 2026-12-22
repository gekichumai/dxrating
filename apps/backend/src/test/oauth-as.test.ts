import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

vi.hoisted(() => {
  process.env.CLOUD_SAVE_MODE = 'optin'
  process.env.CLOUD_SAVE_ALLOWLIST_EMAILS = ''
  process.env.SERVER_IMPORTS = 'on'
  process.env.LXNS_CLIENT_ID = 'synthetic-client'
  process.env.LXNS_CLIENT_SECRET = 'synthetic-secret'
  process.env.MAISHIFT_API_KEY = 'synthetic-maishift-api-key'
  process.env.MAISHIFT_CLIENT_ID = 'synthetic-maishift-client-id'
  process.env.DIVING_FISH_CLIENT_ID = 'synthetic-df-client-id'
  process.env.DIVING_FISH_CLIENT_SECRET = 'synthetic-df-client-secret'
  process.env.KAMAITACHI_CLIENT_ID = 'synthetic-tachi-client-id'
  process.env.KAMAITACHI_CLIENT_SECRET = 'synthetic-tachi-client-secret'
})

const upstream = vi.hoisted(() => {
  const realFetch = globalThis.fetch
  const state = {
    http: undefined as
      | undefined
      | ((url: URL, init?: RequestInit) => Promise<Response | undefined> | Response | undefined),
  }
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return realFetch(input, init)
    const response = await state.http?.(url, init)
    if (response) return response
    throw new Error(`Unexpected upstream request ${url.href}`)
  }) as typeof fetch
  return state
})

import { CLOUD_SAVE_EXPECTED_USER_HEADER } from '@gekichumai/api-contract'
import { Effect } from 'effect'
import { Database } from '../db/index'
import { appRuntime } from '../runtime'
import { FeatureFlags } from '../services/feature-flags'
import { publishedCatalog, UMIYURI_MASTER } from '../services/mcp/test-fixture'
import { addAllowlistedClient, listOAuthClients, revokeOAuthClient } from '../services/oauth-as/service'
import { pkceChallengeS256 } from '../services/upstream-oauth/pkce'
import { api, session, testPool } from './cloud-save-helpers'
import {
  bindCookieToUser,
  cleanDatabase,
  extractSessionCookie,
  getBaseUrl,
  setupTestServer,
  signIn,
  signUp,
  teardownTestServer,
} from './setup'

const invalidateFeatureFlags = (userId: string) =>
  appRuntime.runPromise(Effect.flatMap(FeatureFlags, (ff) => ff.invalidate(userId)))

const setupPublishedCatalog = async (pool: pg.Pool, body: string) => {
  await pool.query('DROP SCHEMA IF EXISTS dxdata CASCADE')
  await pool.query(`
    CREATE SCHEMA dxdata;
    CREATE TABLE dxdata.catalog_build_runs (
      id BIGINT PRIMARY KEY,
      status TEXT NOT NULL,
      api_schema_version INTEGER NOT NULL
    );
    CREATE TABLE dxdata.catalog_publications (
      channel TEXT PRIMARY KEY,
      catalog_run_id BIGINT NOT NULL
    );
    CREATE TABLE dxdata.catalog_snapshots (
      catalog_run_id BIGINT PRIMARY KEY,
      api_schema_version INTEGER NOT NULL,
      body_sha256 TEXT NOT NULL,
      byte_length BIGINT NOT NULL,
      content_type TEXT NOT NULL,
      body_text TEXT NOT NULL
    );
  `)
  await pool.query(`INSERT INTO dxdata.catalog_build_runs (id, status, api_schema_version) VALUES (1, 'published', 1)`)
  await pool.query(`INSERT INTO dxdata.catalog_publications (channel, catalog_run_id) VALUES ('production-v1', 1)`)
  await pool.query(
    `INSERT INTO dxdata.catalog_snapshots (catalog_run_id, api_schema_version, body_sha256, byte_length, content_type, body_text)
     VALUES (1, 1, $1, $2, 'application/json', $3)`,
    [createHash('sha256').update(body).digest('hex'), Buffer.byteLength(body), body],
  )
}

function makePkcePair() {
  const verifier = randomBytes(48).toString('base64url')
  return { verifier, challenge: pkceChallengeS256(verifier) }
}

async function rawUserWithoutCloudSave(pool: pg.Pool, email: string) {
  await signUp(email, 'password123', email.split('@')[0]!)
  const cookie = extractSessionCookie(await signIn(email, 'password123'))
  const { rows } = await pool.query<{ id: string }>('SELECT id FROM "user" WHERE email = $1', [email.toLowerCase()])
  const userId = rows[0]!.id
  bindCookieToUser(cookie, userId)
  return { cookie, userId }
}

async function registerDcr(
  redirectUris: string[],
  clientName = 'Test MCP Client',
  extra?: Record<string, unknown>,
  ip?: string,
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (ip) headers['x-forwarded-for'] = ip
  const res = await fetch(`${getBaseUrl()}/oauth/register`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: redirectUris,
      client_uri: 'https://claude.ai',
      token_endpoint_auth_method: 'none',
      ...extra,
    }),
  })
  const body = await res.json().catch(() => null)
  return { status: res.status, body, headers: res.headers }
}

async function postToken(params: Record<string, string>, asJson = false) {
  const headers: Record<string, string> = {
    'Content-Type': asJson ? 'application/json' : 'application/x-www-form-urlencoded',
  }
  const body = asJson ? JSON.stringify(params) : new URLSearchParams(params).toString()
  const res = await fetch(`${getBaseUrl()}/oauth/token`, { method: 'POST', headers, body })
  const json = await res.json().catch(() => null)
  return { status: res.status, body: json, headers: res.headers }
}

async function postMcp(path: '/mcp' | '/my/mcp', body: unknown, token?: string) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'Mcp-Protocol-Version': '2025-06-18',
  }
  if (token !== undefined) headers.Authorization = `Bearer ${token}`
  return fetch(`${getBaseUrl()}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

async function meApi<T = any>(token: string, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  const init: RequestInit = { method, headers }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const response = await fetch(`${getBaseUrl()}/api/v1${path}`, init)
  return { status: response.status, body: (await response.json().catch(() => null)) as T }
}

describe('OAuth 2.1 Authorization Server and /my/mcp', () => {
  const pool = testPool()

  beforeAll(async () => {
    await setupTestServer()
    await setupPublishedCatalog(pool, JSON.stringify(publishedCatalog))
  })

  afterAll(async () => {
    await cleanDatabase()
    await pool.query('DROP SCHEMA IF EXISTS dxdata CASCADE')
    await teardownTestServer()
    await pool.end()
  })

  beforeEach(async () => {
    upstream.http = undefined
    await cleanDatabase()
  })

  it('serves RFC 9728 protected-resource and RFC 8414 authorization-server metadata with CORS', async () => {
    const base = getBaseUrl()
    const prRes = await fetch(`${base}/.well-known/oauth-protected-resource`, {
      headers: { Origin: 'https://claude.ai' },
    })
    expect(prRes.status).toBe(200)
    expect(prRes.headers.get('access-control-expose-headers')).toContain('WWW-Authenticate')
    const prBody = (await prRes.json()) as Record<string, unknown>
    expect(prBody).toMatchObject({
      resource: `${base}/my/mcp`,
      authorization_servers: [base],
      scopes_supported: ['scores:read', 'imports:trigger', 'scores:write'],
      bearer_methods_supported: ['header'],
    })

    const prSubRes = await fetch(`${base}/.well-known/oauth-protected-resource/my/mcp`)
    expect(prSubRes.status).toBe(200)
    expect(await prSubRes.json()).toEqual(prBody)

    const asRes = await fetch(`${base}/.well-known/oauth-authorization-server`)
    expect(asRes.status).toBe(200)
    const asBody = (await asRes.json()) as Record<string, unknown>
    expect(asBody).toMatchObject({
      issuer: base,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      revocation_endpoint: `${base}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
      scopes_supported: ['scores:read', 'imports:trigger', 'scores:write'],
    })
    expect(String(asBody.authorization_endpoint)).toMatch(/\/oauth\/authorize$/)

    // Behind Cloudflare + Traefik, X-Forwarded-Proto may arrive as 'http'; production *.dxrating.net
    // and CF-Visitor: {"scheme":"https"} requests still advertise https:// URLs in discovery & 401 headers.
    const proxiedHeaders = {
      'X-Forwarded-Host': 'mcp.dxrating.net',
      'X-Forwarded-Proto': 'http',
      'CF-Visitor': '{"scheme":"https"}',
    }
    const proxiedPr = await fetch(`${base}/.well-known/oauth-protected-resource/my/mcp`, { headers: proxiedHeaders })
    expect(proxiedPr.status).toBe(200)
    expect(await proxiedPr.json()).toMatchObject({
      resource: 'https://mcp.dxrating.net/my/mcp',
      authorization_servers: ['https://mcp.dxrating.net'],
    })
    const proxiedAs = await fetch(`${base}/.well-known/oauth-authorization-server`, { headers: proxiedHeaders })
    expect(proxiedAs.status).toBe(200)
    expect(await proxiedAs.json()).toMatchObject({
      issuer: 'https://mcp.dxrating.net',
      token_endpoint: 'https://mcp.dxrating.net/oauth/token',
      registration_endpoint: 'https://mcp.dxrating.net/oauth/register',
      revocation_endpoint: 'https://mcp.dxrating.net/oauth/revoke',
    })
    const proxiedMcp = await fetch(`${base}/my/mcp`, { headers: proxiedHeaders })
    expect(proxiedMcp.status).toBe(401)
    expect(proxiedMcp.headers.get('www-authenticate')).toContain(
      'resource_metadata="https://mcp.dxrating.net/.well-known/oauth-protected-resource/my/mcp"',
    )
  })

  it('validates DCR metadata, rejects confidential/SSRF redirect URIs, and rate limits per IP', async () => {
    const ok = await registerDcr(['http://127.0.0.1/callback'], 'Local CLI', undefined, '198.51.100.10')
    expect(ok.status).toBe(201)
    expect(ok.body.client_id).toMatch(/^dxr_cli_/)
    expect(ok.body.token_endpoint_auth_method).toBe('none')

    const confidential = await registerDcr(
      ['https://client.example.com/cb'],
      'Bad Confidential',
      { token_endpoint_auth_method: 'client_secret_post' },
      '198.51.100.11',
    )
    expect(confidential.status).toBe(400)
    expect(confidential.body.error).toBe('invalid_client_metadata')

    const ssrf = await registerDcr(['https://169.254.169.254/latest/meta-data'], 'SSRF', undefined, '198.51.100.12')
    expect(ssrf.status).toBe(400)
    expect(ssrf.body.error).toBe('invalid_client_metadata')

    const nonHttps = await registerDcr(['http://evil.example.com/cb'], 'HTTP', undefined, '198.51.100.13')
    expect(nonHttps.status).toBe(400)

    // IP rate limit: 30 registrations per hour
    const burstIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}`
    for (let i = 0; i < 30; i++) {
      const r = await registerDcr(['http://127.0.0.1/cb'], `Burst ${i}`, undefined, burstIp)
      expect(r.status, `iteration ${i}`).toBe(201)
    }
    const blocked = await registerDcr(['http://127.0.0.1/cb'], 'Burst 31', undefined, burstIp)
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('retry-after')).toBeTruthy()
  })

  it('runs the full PKCE authorization code + rotating refresh token + /my/mcp + replay revocation flow', async () => {
    const reg = await registerDcr(['http://127.0.0.1/callback'], 'Claude Code CLI', undefined, '198.51.100.20')
    expect(reg.status).toBe(201)
    const clientId = reg.body.client_id as string

    // Unauthenticated requests to /my/mcp return 401 + WWW-Authenticate on GET, POST, DELETE
    const expectedResourceMetadata = `${getBaseUrl()}/.well-known/oauth-protected-resource/my/mcp`
    for (const method of ['GET', 'DELETE'] as const) {
      const r = await fetch(`${getBaseUrl()}/my/mcp`, { method })
      expect(r.status).toBe(401)
      expect(r.headers.get('www-authenticate')).toContain(`resource_metadata="${expectedResourceMetadata}"`)
    }
    const postUnauth = await postMcp('/my/mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    })
    expect(postUnauth.status).toBe(401)
    expect(postUnauth.headers.get('www-authenticate')).toContain(`resource_metadata="${expectedResourceMetadata}"`)

    // /mcp without auth still answers 200 OK with the 5 public tools
    const publicMcp = await postMcp('/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    expect(publicMcp.status).toBe(200)
    const publicTools = (await publicMcp.json()).result.tools as Array<{ name: string }>
    expect(publicTools.map((t) => t.name)).toHaveLength(5)

    // User signs in WITHOUT cloud_save initially -> OAuth approve implicitly opts in (S1 #118 AC4)
    const { cookie, userId } = await rawUserWithoutCloudSave(pool, `oauth-${randomUUID()}@example.com`)
    const { cookie: otherCookie, userId: otherUserId } = await session(pool, `other-${randomUUID()}@example.com`)
    const otherSaveRes = await api<{ id: string }>(
      otherCookie,
      'POST',
      '/saves',
      { name: 'Someone Else Save', region: 'jp' },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: otherUserId },
    )
    expect(otherSaveRes.status).toBe(200)

    const pkce = makePkcePair()
    // RFC 8252 §7.3 dynamic loopback port matches registered http://127.0.0.1/callback
    const redirectUri = 'http://127.0.0.1:54321/callback'

    const preview = await api<any>(
      cookie,
      'POST',
      '/me/oauth/authorize/preview',
      {
        clientId,
        redirectUri,
        responseType: 'code',
        scope: 'scores:read imports:trigger',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        state: 'st_xyz',
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(preview.status).toBe(200)
    expect(preview.body.client).toMatchObject({
      clientId,
      clientName: 'Claude Code CLI',
      registrationType: 'dcr',
      redirectUri,
      redirectOrigin: 'http://127.0.0.1:54321',
    })
    expect(preview.body.requestedScopes).toEqual(['scores:read', 'imports:trigger'])
    expect(preview.body.cloudSaveEnabled).toBe(false)

    // Denying authorization returns redirectUrl with error=access_denied and state, no code
    const deny = await api<{ redirectUrl: string }>(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId,
        redirectUri,
        responseType: 'code',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        state: 'st_xyz',
        decision: 'deny',
        scopes: [],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(deny.status).toBe(200)
    const denyUrl = new URL(deny.body.redirectUrl)
    expect(denyUrl.searchParams.get('error')).toBe('access_denied')
    expect(denyUrl.searchParams.get('state')).toBe('st_xyz')
    expect(denyUrl.searchParams.get('code')).toBeNull()

    // Rejects pinning to another user's save
    const badPin = await api(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId,
        redirectUri,
        responseType: 'code',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        state: 'st_xyz',
        decision: 'approve',
        scopes: ['scores:read'],
        pinnedSaveId: otherSaveRes.body.id,
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(badPin.status).toBe(404)

    // Approving with scopes creates SHA-256 hashed auth code and implicitly enables cloud_save
    const approve = await api<{ redirectUrl: string }>(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId,
        redirectUri,
        responseType: 'code',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        state: 'st_xyz',
        decision: 'approve',
        scopes: ['scores:read', 'scores:write'],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(approve.status).toBe(200)
    const approvedUrl = new URL(approve.body.redirectUrl)
    const rawCode = approvedUrl.searchParams.get('code')!
    expect(rawCode).toMatch(/^dxr_oc_/)
    expect(approvedUrl.searchParams.get('state')).toBe('st_xyz')

    // Confirm raw auth code is never stored plaintext in DB
    const codeRow = await pool.query('SELECT code_hash FROM oauth_authorization_codes WHERE user_id = $1', [userId])
    expect(codeRow.rows[0]!.code_hash).toBe(createHash('sha256').update(rawCode).digest('hex'))

    await invalidateFeatureFlags(userId)

    // Create a save + call /oauth/token checks
    const saveRes = await api<{ id: string }>(
      cookie,
      'POST',
      '/saves',
      { name: 'My JP Save', region: 'jp' },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(saveRes.status).toBe(200)

    // Separate authorization codes verify that a failed PKCE or redirect_uri check burns the single-use code.
    const badPkceApprove = await api<{ redirectUrl: string }>(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId,
        redirectUri,
        responseType: 'code',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        state: 'st_bad_pkce',
        decision: 'approve',
        scopes: ['scores:read'],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(badPkceApprove.status).toBe(200)
    const badPkceCode = new URL(badPkceApprove.body.redirectUrl).searchParams.get('code')!

    const badPkce = await postToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: badPkceCode,
      redirect_uri: redirectUri,
      code_verifier: 'wrong_verifier_0123456789012345678901234567890123456789',
    })
    expect(badPkce.status).toBe(400)
    expect(badPkce.body.error).toBe('invalid_grant')

    // Even with the right verifier afterwards, the burned code cannot be reused.
    const burnedReuse = await postToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: badPkceCode,
      redirect_uri: redirectUri,
      code_verifier: pkce.verifier,
    })
    expect(burnedReuse.status).toBe(400)
    expect(burnedReuse.body.error).toBe('invalid_grant')

    const badRedirectApprove = await api<{ redirectUrl: string }>(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId,
        redirectUri,
        responseType: 'code',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        state: 'st_bad_redir',
        decision: 'approve',
        scopes: ['scores:read'],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(badRedirectApprove.status).toBe(200)
    const badRedirectCode = new URL(badRedirectApprove.body.redirectUrl).searchParams.get('code')!

    const badRedirect = await postToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: badRedirectCode,
      redirect_uri: 'http://127.0.0.1:9999/callback',
      code_verifier: pkce.verifier,
    })
    expect(badRedirect.status).toBe(400)
    expect(badRedirect.body.error).toBe('invalid_grant')

    // Valid token exchange (form-urlencoded) on the approved rawCode
    const tok1 = await postToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: rawCode,
      redirect_uri: redirectUri,
      code_verifier: pkce.verifier,
    })
    expect(tok1.status).toBe(200)
    expect(tok1.headers.get('cache-control')).toContain('no-store')
    expect(tok1.body).toMatchObject({
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'scores:read scores:write',
    })
    const accessToken1 = tok1.body.access_token as string
    const refreshToken1 = tok1.body.refresh_token as string
    expect(accessToken1).toMatch(/^dxr_oat_/)
    expect(refreshToken1).toMatch(/^dxr_ort_/)

    // Single-use code: replay fails
    const codeReplay = await postToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: rawCode,
      redirect_uri: redirectUri,
      code_verifier: pkce.verifier,
    })
    expect(codeReplay.status).toBe(400)
    expect(codeReplay.body.error).toBe('invalid_grant')

    // Use dxr_oat_ on /my/mcp and /api/v1/me/*
    const toolsRes = await postMcp('/my/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }, accessToken1)
    expect(toolsRes.status).toBe(200)
    const toolNames = ((await toolsRes.json()).result.tools as Array<{ name: string }>).map((t) => t.name)
    expect(toolNames).toContain('list_my_saves')
    expect(toolNames).toContain('get_my_best50')
    expect(toolNames).toContain('record_my_score')
    expect(toolNames).not.toContain('trigger_my_import') // imports:trigger not approved

    // record_my_score writes with client_reported verification
    const reportRes = await postMcp(
      '/my/mcp',
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'record_my_score',
          arguments: {
            saveId: saveRes.body.id,
            sheetId: UMIYURI_MASTER,
            achievement: 1005000,
            comboFlag: 'fc',
            dxScore: 2100,
          },
        },
      },
      accessToken1,
    )
    expect(reportRes.status).toBe(200)
    const reportJson = await reportRes.json()
    expect(reportJson.result.isError).not.toBe(true)

    // Default grant (omitting resource) binds to canonical /my/mcp: accepted on /my/mcp, rejected on /api/v1/me/*
    const meSaves = await meApi(accessToken1, 'GET', '/me/saves')
    expect(meSaves.status).toBe(401)

    // Rotate refresh token (JSON body supported too)
    const tok2 = await postToken(
      { grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken1 },
      true,
    )
    expect(tok2.status).toBe(200)
    const accessToken2 = tok2.body.access_token as string
    const refreshToken2 = tok2.body.refresh_token as string
    expect(accessToken2).toMatch(/^dxr_oat_/)
    expect(accessToken2).not.toBe(accessToken1)
    expect(refreshToken2).not.toBe(refreshToken1)

    // Concurrent refresh race on refreshToken2: at most one succeeds
    const [rA, rB] = await Promise.all([
      postToken({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken2 }),
      postToken({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken2 }),
    ])
    const statuses = [rA.status, rB.status].sort()
    expect(statuses).toEqual([200, 400])

    // Replay of refreshToken1 (already rotated) triggers grant-wide revocation!
    const replayRefresh = await postToken({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken1,
    })
    expect(replayRefresh.status).toBe(400)
    expect(replayRefresh.body.error).toBe('invalid_grant')

    // Every token under the grant (including the newest winner from concurrent refresh) is now rejected!
    const winnerToken = (rA.status === 200 ? rA.body.access_token : rB.body.access_token) as string
    const afterReplayMcp = await postMcp(
      '/my/mcp',
      { jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} },
      winnerToken,
    )
    expect(afterReplayMcp.status).toBe(401)
    expect(afterReplayMcp.headers.get('www-authenticate')).toContain('error="invalid_token"')

    const afterReplayMe = await meApi(winnerToken, 'GET', '/me/saves')
    expect(afterReplayMe.status).toBe(401)
  })

  it('supports allowlisted confidential clients, RFC 7009 revocation, and session grant management', async () => {
    const client = await appRuntime.runPromise(
      Effect.flatMap(Database, (db) =>
        addAllowlistedClient(db, {
          clientName: 'Verified Server App',
          redirectUris: ['https://verified.example.com/oauth/cb'],
          clientUri: 'https://verified.example.com',
          confidential: true,
          allowedScopes: ['scores:read', 'imports:trigger'],
        }),
      ),
    )
    expect(client.plaintextSecret).toMatch(/^dxr_cs_/)

    const listed = await appRuntime.runPromise(Effect.flatMap(Database, (db) => listOAuthClients(db)))
    expect(listed.some((c) => c.client_id === client.clientId)).toBe(true)

    const { cookie, userId } = await session(pool, `conf-${randomUUID()}@example.com`)
    const pkce = makePkcePair()

    // Exceeding client allowed_scopes on approve fails
    const overScope = await api(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId: client.clientId,
        redirectUri: 'https://verified.example.com/oauth/cb',
        responseType: 'code',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        decision: 'approve',
        scopes: ['scores:write'],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(overScope.status).toBe(400)

    const approve = await api<{ redirectUrl: string }>(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId: client.clientId,
        redirectUri: 'https://verified.example.com/oauth/cb',
        responseType: 'code',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        decision: 'approve',
        scopes: ['scores:read'],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(approve.status).toBe(200)
    const code = new URL(approve.body.redirectUrl).searchParams.get('code')!

    // Confidential client without client_secret fails on /oauth/token
    const noSecret = await postToken({
      grant_type: 'authorization_code',
      client_id: client.clientId,
      code,
      redirect_uri: 'https://verified.example.com/oauth/cb',
      code_verifier: pkce.verifier,
    })
    expect(noSecret.status).toBe(401)
    expect(noSecret.body.error).toBe('invalid_client')

    // Valid client_secret succeeds
    const tok = await postToken({
      grant_type: 'authorization_code',
      client_id: client.clientId,
      client_secret: client.plaintextSecret!,
      code,
      redirect_uri: 'https://verified.example.com/oauth/cb',
      code_verifier: pkce.verifier,
    })
    expect(tok.status).toBe(200)
    const accessToken = tok.body.access_token as string
    expect(
      (await postMcp('/my/mcp', { jsonrpc: '2.0', id: 20, method: 'tools/list', params: {} }, accessToken)).status,
    ).toBe(200)

    // User lists grants and sees Verified Server App
    const grantsRes = await api<{
      grants: Array<{ id: string; clientName: string; registrationType: string; revokedAt: string | null }>
    }>(cookie, 'GET', '/me/oauth/grants', undefined, { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId })
    expect(grantsRes.status).toBe(200)
    expect(grantsRes.body.grants[0]).toMatchObject({
      clientName: 'Verified Server App',
      registrationType: 'allowlisted',
      revokedAt: null,
    })

    // RFC 7009 revoke endpoint invalidates the token & grant
    const revRes = await fetch(`${getBaseUrl()}/oauth/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token: accessToken,
        client_id: client.clientId,
        client_secret: client.plaintextSecret!,
      }).toString(),
    })
    expect(revRes.status).toBe(200)
    expect(revRes.headers.get('cache-control')).toContain('no-store')

    expect(
      (await postMcp('/my/mcp', { jsonrpc: '2.0', id: 21, method: 'tools/list', params: {} }, accessToken)).status,
    ).toBe(401)
    const meAfterRevoke = await meApi(accessToken, 'GET', '/me/saves')
    expect(meAfterRevoke.status).toBe(401)

    // Re-approve and test user-initiated revokeGrant + operator revokeOAuthClient
    const pkce2 = makePkcePair()
    const approve2 = await api<{ redirectUrl: string }>(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId: client.clientId,
        redirectUri: 'https://verified.example.com/oauth/cb',
        responseType: 'code',
        codeChallenge: pkce2.challenge,
        codeChallengeMethod: 'S256',
        decision: 'approve',
        scopes: ['scores:read'],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    const code2 = new URL(approve2.body.redirectUrl).searchParams.get('code')!
    const tok2 = await postToken({
      grant_type: 'authorization_code',
      client_id: client.clientId,
      client_secret: client.plaintextSecret!,
      code: code2,
      redirect_uri: 'https://verified.example.com/oauth/cb',
      code_verifier: pkce2.verifier,
    })
    expect(tok2.status).toBe(200)
    const accessTokenBeforeUserRevoke = tok2.body.access_token as string
    expect(
      (
        await postMcp(
          '/my/mcp',
          { jsonrpc: '2.0', id: 22, method: 'tools/list', params: {} },
          accessTokenBeforeUserRevoke,
        )
      ).status,
    ).toBe(200)

    const grantsAfter = await api<{ grants: Array<{ id: string; revokedAt: string | null }> }>(
      cookie,
      'GET',
      '/me/oauth/grants',
      undefined,
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    const activeGrant = grantsAfter.body.grants.find((g) => g.revokedAt === null)!
    const userRevoke = await api<{ revoked: boolean }>(
      cookie,
      'POST',
      `/me/oauth/grants/${activeGrant.id}/revoke`,
      { id: activeGrant.id },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(userRevoke.status).toBe(200)
    expect(userRevoke.body.revoked).toBe(true)

    expect(
      (
        await postMcp(
          '/my/mcp',
          { jsonrpc: '2.0', id: 23, method: 'tools/list', params: {} },
          accessTokenBeforeUserRevoke,
        )
      ).status,
    ).toBe(401)
    const meAfterUserRevoke = await meApi(accessTokenBeforeUserRevoke, 'GET', '/me/saves')
    expect(meAfterUserRevoke.status).toBe(401)

    const cliRevoke = await appRuntime.runPromise(
      Effect.flatMap(Database, (db) => revokeOAuthClient(db, client.clientId)),
    )
    expect(cliRevoke.revoked).toBe(true)
  })

  it('enforces RFC 8707 resource binding across authorize, token, refresh, /my/mcp, and /api/v1/me', async () => {
    const base = getBaseUrl()
    const reg = await registerDcr(
      ['http://127.0.0.1:41234/callback'],
      'Resource Bound Client',
      undefined,
      '198.51.100.30',
    )
    expect(reg.status).toBe(201)
    const clientId = reg.body.client_id as string

    const { cookie, userId } = await session(pool, `res-${randomUUID()}@example.com`)
    await api(
      cookie,
      'POST',
      '/saves',
      { name: 'Res Save', region: 'jp' },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )

    const pkce = makePkcePair()

    // Rejects unknown/external resource at authorizePreview and authorizeDecision
    const badPreview = await api<{ data: { oauthError: string } }>(
      cookie,
      'POST',
      '/me/oauth/authorize/preview',
      {
        clientId,
        redirectUri: 'http://127.0.0.1:41234/callback',
        responseType: 'code',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        resource: 'https://evil.example.com/my/mcp',
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(badPreview.status).toBe(400)
    expect(badPreview.body.data.oauthError).toBe('invalid_target')

    // Reconnect with a different ephemeral loopback IP port even though DCR registered port 41234 (RFC 8252 §7.3)
    const reconnectUri = 'http://127.0.0.1:59876/callback'
    const mcpResource = `${base}/my/mcp`
    const meResource = `${base}/api/v1/me`

    const preview = await api<{ allowedScopes: string[]; requestedScopes: string[] }>(
      cookie,
      'POST',
      '/me/oauth/authorize/preview',
      {
        clientId,
        redirectUri: reconnectUri,
        responseType: 'code',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        resource: mcpResource,
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(preview.status).toBe(200)
    expect(preview.body.allowedScopes).toEqual(['scores:read', 'imports:trigger', 'scores:write'])

    const approveMcp = await api<{ redirectUrl: string }>(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId,
        redirectUri: reconnectUri,
        responseType: 'code',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        resource: mcpResource,
        decision: 'approve',
        scopes: ['scores:read'],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    expect(approveMcp.status).toBe(200)
    const codeMcp = new URL(approveMcp.body.redirectUrl).searchParams.get('code')!

    // Token exchange MUST match the exact ephemeral loopback port used in authorize (not 41234)
    const wrongPortExchange = await postToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: codeMcp,
      redirect_uri: 'http://127.0.0.1:41234/callback',
      code_verifier: pkce.verifier,
      resource: mcpResource,
    })
    expect(wrongPortExchange.status).toBe(400)

    // Re-issue for mismatch resource check on exchange
    const pkce2 = makePkcePair()
    const approveMcp2 = await api<{ redirectUrl: string }>(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId,
        redirectUri: reconnectUri,
        responseType: 'code',
        codeChallenge: pkce2.challenge,
        codeChallengeMethod: 'S256',
        resource: mcpResource,
        decision: 'approve',
        scopes: ['scores:read'],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    const codeMcp2 = new URL(approveMcp2.body.redirectUrl).searchParams.get('code')!
    const mismatchResourceExchange = await postToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: codeMcp2,
      redirect_uri: reconnectUri,
      code_verifier: pkce2.verifier,
      resource: meResource,
    })
    expect(mismatchResourceExchange.status).toBe(400)
    expect(mismatchResourceExchange.body.error).toBe('invalid_target')

    // Valid exchange with matching resource
    const pkce3 = makePkcePair()
    const approveMcp3 = await api<{ redirectUrl: string }>(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId,
        redirectUri: reconnectUri,
        responseType: 'code',
        codeChallenge: pkce3.challenge,
        codeChallengeMethod: 'S256',
        resource: mcpResource,
        decision: 'approve',
        scopes: ['scores:read'],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    const codeMcp3 = new URL(approveMcp3.body.redirectUrl).searchParams.get('code')!
    const tokMcp = await postToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: codeMcp3,
      redirect_uri: reconnectUri,
      code_verifier: pkce3.verifier,
      resource: mcpResource,
    })
    expect(tokMcp.status).toBe(200)
    const mcpAccessToken = tokMcp.body.access_token as string
    const mcpRefreshToken = tokMcp.body.refresh_token as string

    // Persisted oauth_grants.resource matches normalized resource URL
    const grantRow = await pool.query<{ resource: string | null }>(
      'SELECT resource FROM oauth_grants WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [userId],
    )
    expect(grantRow.rows[0]?.resource).toBe(mcpResource)

    // MCP-bound token works on /my/mcp, MUST be rejected on /api/v1/me/*
    const mcpCall = await postMcp(
      '/my/mcp',
      { jsonrpc: '2.0', id: 10, method: 'tools/list', params: {} },
      mcpAccessToken,
    )
    expect(mcpCall.status).toBe(200)
    const meCallWithMcpToken = await meApi(mcpAccessToken, 'GET', '/me/saves')
    expect(meCallWithMcpToken.status).toBe(401)

    // Refresh with mismatched resource is rejected; matching resource rotates cleanly and keeps binding
    const badRefreshResource = await postToken({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: mcpRefreshToken,
      resource: meResource,
    })
    expect(badRefreshResource.status).toBe(400)
    expect(badRefreshResource.body.error).toBe('invalid_target')

    const goodRefreshResource = await postToken({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: mcpRefreshToken,
      resource: mcpResource,
    })
    expect(goodRefreshResource.status).toBe(200)
    expect((await meApi(goodRefreshResource.body.access_token as string, 'GET', '/me/saves')).status).toBe(401)
    expect(
      (
        await postMcp(
          '/my/mcp',
          { jsonrpc: '2.0', id: 11, method: 'tools/list', params: {} },
          goodRefreshResource.body.access_token as string,
        )
      ).status,
    ).toBe(200)

    // /api/v1/me-bound token works on /api/v1/me/saves and MUST be rejected on /my/mcp
    const pkceMe = makePkcePair()
    const approveMe = await api<{ redirectUrl: string }>(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId,
        redirectUri: reconnectUri,
        responseType: 'code',
        codeChallenge: pkceMe.challenge,
        codeChallengeMethod: 'S256',
        resource: meResource,
        decision: 'approve',
        scopes: ['scores:read'],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    const codeMe = new URL(approveMe.body.redirectUrl).searchParams.get('code')!
    const tokMe = await postToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: codeMe,
      redirect_uri: reconnectUri,
      code_verifier: pkceMe.verifier,
      resource: meResource,
    })
    expect(tokMe.status).toBe(200)
    expect((await meApi(tokMe.body.access_token as string, 'GET', '/me/saves')).status).toBe(200)
    expect(
      (
        await postMcp(
          '/my/mcp',
          { jsonrpc: '2.0', id: 12, method: 'tools/list', params: {} },
          tokMe.body.access_token as string,
        )
      ).status,
    ).toBe(401)

    // Repeated resource form parameters (and JSON array resource) are rejected with invalid_target (RFC 8707 §2.2)
    const multiFormBody = new URLSearchParams()
    multiFormBody.append('grant_type', 'refresh_token')
    multiFormBody.append('client_id', clientId)
    multiFormBody.append('refresh_token', tokMe.body.refresh_token as string)
    multiFormBody.append('resource', mcpResource)
    multiFormBody.append('resource', meResource)
    const multiResourceRes = await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: multiFormBody.toString(),
    })
    expect(multiResourceRes.status).toBe(400)
    expect((await multiResourceRes.json()).error).toBe('invalid_target')

    // Null-audience grant rows in DB (if ever present) are rejected at both /my/mcp and /api/v1/me/* and on refresh
    const latestMeGrant = await pool.query<{ id: string }>(
      'SELECT id FROM oauth_grants WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [userId],
    )
    const targetGrantId = latestMeGrant.rows[0]!.id
    await pool.query('UPDATE oauth_grants SET resource = NULL WHERE id = $1', [targetGrantId])
    expect((await meApi(tokMe.body.access_token as string, 'GET', '/me/saves')).status).toBe(401)
    expect(
      (
        await postMcp(
          '/my/mcp',
          { jsonrpc: '2.0', id: 13, method: 'tools/list', params: {} },
          tokMe.body.access_token as string,
        )
      ).status,
    ).toBe(401)
    const nullGrantRefresh = await postToken({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: tokMe.body.refresh_token as string,
    })
    expect(nullGrantRefresh.status).toBe(400)
    expect(nullGrantRefresh.body.error).toBe('invalid_grant')
  })

  it('bounds OAuth request bodies before parsing, checks DCR rate limit first, and checks cloud_save before consuming/rotating', async () => {
    const base = getBaseUrl()

    // 1. Oversized Content-Length (>16 KiB) rejected with 413 + no-store on register, token, and revoke
    const oversizedJson = JSON.stringify({ client_name: 'Huge', padding: 'x'.repeat(20_000) })
    for (const path of ['/oauth/register', '/oauth/token', '/oauth/revoke']) {
      const r = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `198.51.100.${path.length}` },
        body: oversizedJson,
      })
      expect(r.status, path).toBe(413)
      expect(r.headers.get('cache-control')).toContain('no-store')
    }

    // Streamed chunked upload without Content-Length exceeding 16 KiB is rejected cleanly by TransformStream
    const chunkStream = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new TextEncoder().encode('x'.repeat(4096))
        for (let i = 0; i < 6; i++) controller.enqueue(chunk)
        controller.close()
      },
    })
    const streamedToken = await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: chunkStream,
      duplex: 'half',
    } as RequestInit)
    expect(streamedToken.status).toBe(413)

    // 2. DCR rate limit runs BEFORE body parsing (malformed JSON / invalid body from a rate-limited IP returns 429, not 400)
    const limitIp = `203.0.113.${Math.floor(Math.random() * 100) + 150}`
    for (let i = 0; i < 30; i++) {
      await registerDcr(['http://127.0.0.1/cb'], `PreParse ${i}`, undefined, limitIp)
    }
    const throttledMalformed = await fetch(`${base}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': limitIp },
      body: '{invalid-json',
    })
    expect(throttledMalformed.status).toBe(429)
    expect(throttledMalformed.headers.get('retry-after')).toBeTruthy()

    // 3. Disabled cloud_save leaves authorization code unconsumed and refresh token unrotated
    const reg = await registerDcr(
      ['http://127.0.0.1/callback'],
      'Cloud Save Preserve Client',
      undefined,
      '198.51.100.40',
    )
    const clientId = reg.body.client_id as string
    const { cookie, userId } = await session(pool, `preserve-${randomUUID()}@example.com`)
    const pkce = makePkcePair()
    const approve = await api<{ redirectUrl: string }>(
      cookie,
      'POST',
      '/me/oauth/authorize/decision',
      {
        clientId,
        redirectUri: 'http://127.0.0.1/callback',
        responseType: 'code',
        codeChallenge: pkce.challenge,
        codeChallengeMethod: 'S256',
        decision: 'approve',
        scopes: ['scores:read'],
      },
      { [CLOUD_SAVE_EXPECTED_USER_HEADER]: userId },
    )
    const code = new URL(approve.body.redirectUrl).searchParams.get('code')!

    // Disable cloud_save -> code exchange refuses WITHOUT consuming the code
    await pool.query(
      `INSERT INTO feature_flag_overrides (flag, user_id, enabled, source) VALUES ('cloud_save', $1, false, 'admin')
       ON CONFLICT (flag, user_id) DO UPDATE SET enabled = false`,
      [userId],
    )
    await invalidateFeatureFlags(userId)

    const disabledExchange = await postToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: 'http://127.0.0.1/callback',
      code_verifier: pkce.verifier,
    })
    expect(disabledExchange.status).toBe(400)
    const codeState = await pool.query<{ consumed_at: Date | null }>(
      'SELECT consumed_at FROM oauth_authorization_codes WHERE user_id = $1',
      [userId],
    )
    expect(codeState.rows[0]?.consumed_at).toBeNull()

    // Re-enable cloud_save -> same code redeems cleanly!
    await pool.query(`UPDATE feature_flag_overrides SET enabled = true WHERE flag = 'cloud_save' AND user_id = $1`, [
      userId,
    ])
    await invalidateFeatureFlags(userId)

    const recoveredExchange = await postToken({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: 'http://127.0.0.1/callback',
      code_verifier: pkce.verifier,
    })
    expect(recoveredExchange.status).toBe(200)
    const refreshToken = recoveredExchange.body.refresh_token as string

    // Disable cloud_save -> refresh fails WITHOUT rotating or revoking the grant
    await pool.query(`UPDATE feature_flag_overrides SET enabled = false WHERE flag = 'cloud_save' AND user_id = $1`, [
      userId,
    ])
    await invalidateFeatureFlags(userId)

    const disabledRefresh = await postToken({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken,
    })
    expect(disabledRefresh.status).toBe(400)

    // Re-enable cloud_save -> same refresh token still rotates cleanly!
    await pool.query(`UPDATE feature_flag_overrides SET enabled = true WHERE flag = 'cloud_save' AND user_id = $1`, [
      userId,
    ])
    await invalidateFeatureFlags(userId)

    const recoveredRefresh = await postToken({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken,
    })
    expect(recoveredRefresh.status).toBe(200)
  })
})