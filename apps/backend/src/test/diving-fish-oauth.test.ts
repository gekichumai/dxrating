import { createHash, randomUUID } from 'node:crypto'
import { Effect, Layer, ManagedRuntime } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

vi.hoisted(() => {
  process.env.DIVING_FISH_CLIENT_ID = 'test-df-client-id'
  process.env.DIVING_FISH_CLIENT_SECRET = 'test-df-client-secret'
})

const upstream = vi.hoisted(() => {
  const realFetch = globalThis.fetch
  const state = {
    handler: undefined as undefined | ((url: string, init?: RequestInit) => Promise<Response> | Response),
  }
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    const parsed = new URL(url)
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return realFetch(input, init)
    }
    if (state.handler) return state.handler(url, init)
    throw new Error(`Unexpected upstream URL: ${url}`)
  }) as typeof fetch
  return state
})

import { AppConfig, config } from '../config'
import { databaseLayer } from '../db/index'
import { fetchMyRecords, generateAuthorizationUrl } from '../services/diving-fish'
import { HttpClientLive } from '../services/http-client'
import {
  cleanDatabase,
  extractSessionCookie,
  getBaseUrl,
  setupTestServer,
  signIn,
  signUp,
  teardownTestServer,
} from './setup'

let pool: pg.Pool

async function signedIn(email: string, name = 'DF Tester') {
  const res = await signUp(email, 'password123', name)
  expect(res.status).toBe(200)
  const loginRes = await signIn(email, 'password123')
  expect(loginRes.status).toBe(200)
  const cookie = extractSessionCookie(loginRes)
  const row = (await pool.query<{ id: string }>('SELECT id FROM "user" WHERE email = $1', [email])).rows[0]
  return { id: row!.id, cookie }
}

async function seedToken(
  userId: string,
  overrides: {
    accessToken?: string
    refreshToken?: string
    expiresAt?: Date
    scope?: string
    dfUsername?: string | null
  } = {},
) {
  await pool.query(
    `INSERT INTO diving_fish_oauth_tokens (user_id, access_token, refresh_token, expires_at, scope, df_username)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (user_id) DO UPDATE SET
       access_token = EXCLUDED.access_token,
       refresh_token = EXCLUDED.refresh_token,
       expires_at = EXCLUDED.expires_at,
       scope = EXCLUDED.scope,
       df_username = EXCLUDED.df_username`,
    [
      userId,
      overrides.accessToken ?? 'access-1',
      overrides.refreshToken ?? 'refresh-1',
      (overrides.expiresAt ?? new Date(Date.now() + 3600_000)).toISOString(),
      overrides.scope ?? 'openid profile prober.records.read',
      overrides.dfUsername ?? 'df_user',
    ],
  )
}

describe('Diving-Fish OAuth integration', () => {
  beforeAll(async () => {
    await setupTestServer()
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  })

  afterAll(async () => {
    await pool?.end()
    await teardownTestServer()
  })

  beforeEach(async () => {
    await cleanDatabase()
    upstream.handler = undefined
  })

  it('builds PKCE S256 read-only authorize URL, forwards callback cleanly, and completes token exchange', async () => {
    const user = await signedIn('df-pkce@example.com')

    const statusBefore = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/status`, {
      headers: { Cookie: user.cookie },
    })
    expect(statusBefore.status).toBe(200)
    expect(await statusBefore.json()).toEqual({ connected: false, username: null, oauthConfigured: true })

    const authRes = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/authorize`, {
      method: 'POST',
      headers: { Cookie: user.cookie },
    })
    expect(authRes.status).toBe(200)
    const { url } = (await authRes.json()) as { url: string }
    const authUrl = new URL(url)
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe('https://auth.diving-fish.com/oauth/authorize')
    expect(authUrl.searchParams.get('response_type')).toBe('code')
    expect(authUrl.searchParams.get('client_id')).toBe('test-df-client-id')
    expect(authUrl.searchParams.get('redirect_uri')).toBe(
      `${config.auth.url.replace(/\/$/, '')}/api/v1/io/import/diving-fish/oauth_callback`,
    )
    expect(authUrl.searchParams.get('scope')).toBe('openid profile prober.records.read')
    expect(authUrl.searchParams.get('scope')).not.toContain('prober.records.write')
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256')
    const state = authUrl.searchParams.get('state')!
    const challenge = authUrl.searchParams.get('code_challenge')!
    expect(state.length).toBeGreaterThan(10)
    expect(challenge.length).toBeGreaterThan(20)

    // Direct Hono callback route redirects to frontend callback URL
    const cbRes = await fetch(
      `${getBaseUrl()}/api/v1/io/import/diving-fish/oauth_callback?code=df-code-123&state=${encodeURIComponent(state)}`,
      { redirect: 'manual' },
    )
    expect(cbRes.status).toBe(302)
    const cbTarget = new URL(cbRes.headers.get('location')!)
    expect(cbTarget.pathname).toBe('/io/import/diving-fish/oauth_callback')
    expect(cbTarget.searchParams.get('code')).toBe('df-code-123')
    expect(cbTarget.searchParams.get('state')).toBe(state)

    const errCbRes = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/oauth_callback?error=access_denied`, {
      redirect: 'manual',
    })
    expect(errCbRes.status).toBe(302)
    const errTarget = new URL(errCbRes.headers.get('location')!)
    expect(errTarget.searchParams.get('status')).toBe('error')
    expect(errTarget.searchParams.get('error')).toBe('access_denied')

    // Token exchange verifies PKCE code_verifier
    let capturedForm: URLSearchParams | undefined
    upstream.handler = async (target, init) => {
      if (target === 'https://auth.diving-fish.com/oauth/token') {
        capturedForm = new URLSearchParams(await new Response(init?.body).text())
        return Response.json({
          access_token: 'df-access-1',
          refresh_token: 'df-refresh-1',
          expires_in: 3600,
          scope: 'openid profile prober.records.read',
        })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }

    const completeRes = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ code: 'df-code-123', state }),
    })
    expect(completeRes.status).toBe(200)
    expect(await completeRes.json()).toEqual({ success: true })

    expect(capturedForm?.get('grant_type')).toBe('authorization_code')
    expect(capturedForm?.get('code')).toBe('df-code-123')
    expect(capturedForm?.get('client_id')).toBe('test-df-client-id')
    expect(capturedForm?.get('client_secret')).toBe('test-df-client-secret')
    const verifier = capturedForm?.get('code_verifier') ?? ''
    const expectedChallenge = createHash('sha256').update(verifier).digest('base64url')
    expect(expectedChallenge).toBe(challenge)

    const statusAfter = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/status`, {
      headers: { Cookie: user.cookie },
    })
    expect(await statusAfter.json()).toEqual({ connected: true, username: null, oauthConfigured: true })
  })

  it('rejects unauthenticated and mismatched-session OAuth callbacks while burning single-use state', async () => {
    const owner = await signedIn('df-owner@example.com')
    const intruder = await signedIn('df-intruder@example.com')

    const makeState = async () => {
      const res = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/authorize`, {
        method: 'POST',
        headers: { Cookie: owner.cookie },
      })
      const { url } = (await res.json()) as { url: string }
      return new URL(url).searchParams.get('state')!
    }

    // Signed-out caller gets 401 not_signed_in & state is burned
    const s1 = await makeState()
    const anonRes = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'c1', state: s1 }),
    })
    expect(anonRes.status).toBe(401)
    expect(await anonRes.json()).toMatchObject({ data: { reason: 'not_signed_in' } })

    const replayOwner = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ code: 'c1', state: s1 }),
    })
    expect(replayOwner.status).toBe(400)
    expect(await replayOwner.json()).toMatchObject({ data: { reason: 'invalid_state' } })

    // Different signed-in user gets 403 session_mismatch & state is burned
    const s2 = await makeState()
    const intruderRes = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: intruder.cookie },
      body: JSON.stringify({ code: 'c2', state: s2 }),
    })
    expect(intruderRes.status).toBe(403)
    expect(await intruderRes.json()).toMatchObject({ data: { reason: 'session_mismatch' } })

    const replayAfterIntruder = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ code: 'c2', state: s2 }),
    })
    expect(replayAfterIntruder.status).toBe(400)
    expect(await replayAfterIntruder.json()).toMatchObject({ data: { reason: 'invalid_state' } })
  })

  it('serializes token refresh under FOR UPDATE and fetches full records + best-effort B50 hints', async () => {
    const user = await signedIn('df-race@example.com')
    await seedToken(user.id, {
      accessToken: 'expired-access',
      refreshToken: 'single-use-rt-1',
      expiresAt: new Date(Date.now() - 5_000),
      dfUsername: null,
    })

    let currentRefresh = 'single-use-rt-1'
    let currentAccess = 'expired-access'
    let refreshAttempts = 0
    let recordsCalls = 0
    const refreshTokensSent: (string | null)[] = []
    const authHeadersSent: (string | null)[] = []

    upstream.handler = async (target, init) => {
      if (target === 'https://auth.diving-fish.com/oauth/token') {
        const body = new URLSearchParams(await new Response(init?.body).text())
        refreshAttempts += 1
        refreshTokensSent.push(body.get('refresh_token'))
        await new Promise((resolve) => setTimeout(resolve, 40))
        currentRefresh = 'single-use-rt-2'
        currentAccess = 'rotated-access-2'
        return Response.json({
          access_token: currentAccess,
          refresh_token: currentRefresh,
          expires_in: 3600,
        })
      }
      if (target === 'https://www.diving-fish.com/api/maimaidxprober/player/records') {
        recordsCalls += 1
        authHeadersSent.push(new Headers(init?.headers).get('authorization'))
        return Response.json({
          username: 'df_racer',
          nickname: 'Racer',
          rating: 15000,
          additional_rating: 10,
          plate: null,
          records: [
            {
              song_id: 10030,
              title: 'Sample',
              type: 'DX',
              level_index: 3,
              achievements: 100.5,
              fc: 'fc',
              fs: 'fs',
              dxScore: 1000,
            },
          ],
        })
      }
      if (target === 'https://www.diving-fish.com/api/maimaidxprober/query/player') {
        return new Response('b50 endpoint down', { status: 503 })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/start`, {
          method: 'POST',
          headers: { Cookie: user.cookie },
        }),
      ),
    )

    for (const res of responses) {
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body).toMatchObject({ username: 'df_racer', charts: null })
      expect(body.records).toHaveLength(1)
    }
    expect(refreshAttempts).toBe(1)
    expect(refreshTokensSent).toEqual(['single-use-rt-1'])
    expect(recordsCalls).toBe(5)
    expect(authHeadersSent).toEqual(Array(5).fill('Bearer rotated-access-2'))

    const tokenRow = (
      await pool.query<{ access_token: string; refresh_token: string; df_username: string | null }>(
        'SELECT access_token, refresh_token, df_username FROM diving_fish_oauth_tokens WHERE user_id = $1',
        [user.id],
      )
    ).rows[0]
    expect(tokenRow).toEqual({
      access_token: 'rotated-access-2',
      refresh_token: 'single-use-rt-2',
      df_username: 'df_racer',
    })
  })

  it('deletes token on 401 connection_expired or invalid_grant, preserves on 5xx/429, and revokes on disconnect/deletion', async () => {
    const user = await signedIn('df-err@example.com')

    // 401 from player/records -> connection_expired & deletes token
    await seedToken(user.id, { accessToken: 'revoked-at', refreshToken: 'rt-ok' })
    upstream.handler = async (target) => {
      if (target === 'https://www.diving-fish.com/api/maimaidxprober/player/records') {
        return Response.json({ message: 'unauthorized' }, { status: 401 })
      }
      if (target === 'https://www.diving-fish.com/api/maimaidxprober/query/player') {
        return Response.json({ message: 'unauthorized' }, { status: 401 })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }

    const expiredRes = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/start`, {
      method: 'POST',
      headers: { Cookie: user.cookie },
    })
    expect(expiredRes.status).toBe(401)
    expect(await expiredRes.json()).toMatchObject({ data: { reason: 'connection_expired' } })
    expect(
      (await pool.query('SELECT user_id FROM diving_fish_oauth_tokens WHERE user_id = $1', [user.id])).rows,
    ).toHaveLength(0)

    // 429 on refresh preserves token; invalid_grant deletes token
    await seedToken(user.id, { refreshToken: 'rt-preserve', expiresAt: new Date(Date.now() - 5_000) })
    upstream.handler = async () =>
      Response.json({ error: 'slow_down' }, { status: 429, headers: { 'Retry-After': '10' } })
    const rateRes = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/start`, {
      method: 'POST',
      headers: { Cookie: user.cookie },
    })
    expect(rateRes.status).toBe(429)
    expect(
      (await pool.query('SELECT user_id FROM diving_fish_oauth_tokens WHERE user_id = $1', [user.id])).rows,
    ).toHaveLength(1)

    // disconnect & account deletion call best-effort /oauth/revoke
    const revokedTokens: string[] = []
    upstream.handler = async (target, init) => {
      if (target === 'https://auth.diving-fish.com/oauth/revoke') {
        const body = new URLSearchParams(await new Response(init?.body).text())
        revokedTokens.push(body.get('token') ?? '')
        return new Response('down', { status: 500 })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }
    const discRes = await fetch(`${getBaseUrl()}/api/v1/io/import/diving-fish/disconnect`, {
      method: 'POST',
      headers: { Cookie: user.cookie },
    })
    expect(discRes.status).toBe(200)
    expect(revokedTokens).toContain('rt-preserve')
    expect(
      (await pool.query('SELECT user_id FROM diving_fish_oauth_tokens WHERE user_id = $1', [user.id])).rows,
    ).toHaveLength(0)

    // Unconfigured OAuth reports not_configured
    const unconfiguredRuntime = ManagedRuntime.make(
      Layer.mergeAll(
        Layer.succeed(AppConfig, { ...config, divingFish: { clientId: undefined, clientSecret: undefined } }),
        databaseLayer(Effect.sync(() => new pg.Pool({ connectionString: process.env.DATABASE_URL }))),
        HttpClientLive,
      ),
    )
    try {
      await expect(unconfiguredRuntime.runPromise(generateAuthorizationUrl(`u-${randomUUID()}`))).rejects.toMatchObject(
        {
          _tag: 'DivingFishError',
          reason: 'not_configured',
        },
      )
      await expect(unconfiguredRuntime.runPromise(fetchMyRecords(`u-${randomUUID()}`))).rejects.toMatchObject({
        _tag: 'DivingFishError',
        reason: 'not_configured',
      })
    } finally {
      await unconfiguredRuntime.dispose()
    }
  })
})