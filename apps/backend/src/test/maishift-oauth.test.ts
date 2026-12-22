import { createHash, randomUUID } from 'node:crypto'
import { Effect, Layer, ManagedRuntime } from 'effect'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const upstream = vi.hoisted(() => {
  process.env.MAISHIFT_API_KEY = 'synthetic-maishift-api-key'
  process.env.MAISHIFT_CLIENT_ID = 'synthetic-maishift-client-id'
  const realFetch = globalThis.fetch
  const state = {
    handler: undefined as undefined | ((url: string, init?: RequestInit) => Promise<Response> | Response),
  }
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const target = input instanceof Request ? input.url : String(input)
    if (target.startsWith('https://maimai.shiftpsh.com/')) {
      if (state.handler) return state.handler(target, init)
      throw new Error(`Unexpected maishift upstream call in test: ${target}`)
    }
    return realFetch(input, init)
  }) as typeof fetch
  return state
})

import { app } from '../app'
import { AppConfig, config } from '../config'
import { databaseLayer, pool } from '../db/index'
import { HttpClientLive } from '../services/http-client'
import { fetchSongs, generateAuthorizationUrl, fetchPublicRecords } from '../services/maishift/index'
import { cleanDatabase, extractSessionCookie, getBaseUrl, setupTestServer, teardownTestServer } from './setup'

const signedIn = async (email: string) => {
  const res = await fetch(`${getBaseUrl()}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123', name: email.split('@')[0] }),
  })
  expect(res.status).toBe(200)
  const { rows } = await pool.query<{ id: string }>('SELECT id FROM "user" WHERE email = $1', [email])
  return { cookie: extractSessionCookie(res), id: rows[0].id }
}

const seedToken = async (
  userId: string,
  {
    accessToken = 'initial-access',
    refreshToken = 'initial-refresh',
    expiresAt = new Date(Date.now() + 3_600_000),
    handle = null as string | null,
  } = {},
) => {
  await pool.query(
    `INSERT INTO maishift_oauth_tokens (user_id, access_token, refresh_token, expires_at, scope, handle)
     VALUES ($1, $2, $3, $4, 'records offline.access', $5)`,
    [userId, accessToken, refreshToken, expiresAt, handle],
  )
}

const s256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')

describe('maishift OAuth, single-flight songs cache, and public profiles', () => {
  beforeAll(setupTestServer)
  afterAll(teardownTestServer)

  beforeEach(async () => {
    await cleanDatabase()
  })

  afterEach(() => {
    upstream.handler = undefined
  })

  it('issues PKCE S256 authorize URL, redirects callback, and enforces single-use session-bound completion', async () => {
    const initiator = await signedIn('ms-init@example.com')
    const other = await signedIn('ms-other@example.com')

    const authRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/authorize`, {
      method: 'POST',
      headers: { Cookie: initiator.cookie },
    })
    expect(authRes.status).toBe(200)
    const { url } = (await authRes.json()) as { url: string }
    const parsedUrl = new URL(url)
    expect(parsedUrl.origin).toBe('https://maimai.shiftpsh.com')
    expect(parsedUrl.pathname).toBe('/oauth/authorize')
    expect(parsedUrl.searchParams.get('client_id')).toBe('synthetic-maishift-client-id')
    expect(parsedUrl.searchParams.get('scope')).toBe('records offline.access')
    expect(parsedUrl.searchParams.get('code_challenge_method')).toBe('S256')
    expect(parsedUrl.searchParams.get('redirect_uri')).toBe(
      `${config.auth.url}/api/v1/io/import/maishift/oauth_callback`,
    )

    const state = parsedUrl.searchParams.get('state')!
    const challenge = parsedUrl.searchParams.get('code_challenge')!
    const storedState = await pool.query<{ code_verifier: string; user_id: string }>(
      'SELECT code_verifier, user_id FROM maishift_oauth_states WHERE state = $1',
      [state],
    )
    expect(storedState.rows).toHaveLength(1)
    expect(storedState.rows[0].user_id).toBe(initiator.id)
    expect(s256(storedState.rows[0].code_verifier)).toBe(challenge)

    // Callback forwards code + state cleanly to the frontend URL without storing tokens
    const callbackRes = await app.request(
      `/api/v1/io/import/maishift/oauth_callback?${new URLSearchParams({ code: 'auth-code-1', state }).toString()}`,
    )
    expect(callbackRes.status).toBe(302)
    const redirected = new URL(callbackRes.headers.get('location')!)
    expect(redirected.pathname).toBe('/io/import/maishift/oauth_callback')
    expect(redirected.searchParams.get('code')).toBe('auth-code-1')
    expect(redirected.searchParams.get('state')).toBe(state)

    // Error callback forwards status=error
    const errorCallbackRes = await app.request('/api/v1/io/import/maishift/oauth_callback?error=access_denied')
    expect(errorCallbackRes.status).toBe(302)
    expect(errorCallbackRes.headers.get('location')).toContain('status=error&error=access_denied')

    // Other user's session consumes the state and is rejected with 403 session_mismatch
    let tokenCalls = 0
    let lastTokenRequest: { apiKey: string | null; params: URLSearchParams } | undefined
    upstream.handler = async (_target, init) => {
      tokenCalls += 1
      const headers = new Headers(init?.headers)
      const bodyParams = new URLSearchParams(String(await new Response(init?.body).text()))
      lastTokenRequest = { apiKey: headers.get('x-api-key'), params: bodyParams }
      return Response.json({
        access_token: 'access-happy',
        refresh_token: 'refresh-happy',
        expires_in: 3600,
        scope: 'records offline.access',
      })
    }

    const mismatchRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: other.cookie },
      body: JSON.stringify({ code: 'auth-code-1', state }),
    })
    expect(mismatchRes.status).toBe(403)
    expect(await mismatchRes.json()).toMatchObject({ data: { reason: 'session_mismatch' } })
    expect(tokenCalls).toBe(0)

    // Replay of the same state fails with 400 invalid_state because it was atomically consumed
    const replayRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: initiator.cookie },
      body: JSON.stringify({ code: 'auth-code-1', state }),
    })
    expect(replayRes.status).toBe(400)
    expect(await replayRes.json()).toMatchObject({ data: { reason: 'invalid_state' } })

    // Expired state (> 10 minutes old) fails with 400 invalid_state
    const expiredState = `expired-${randomUUID()}`
    await pool.query(
      `INSERT INTO maishift_oauth_states (state, user_id, code_verifier, created_at)
       VALUES ($1, $2, 'verif', NOW() - INTERVAL '11 minutes')`,
      [expiredState, initiator.id],
    )
    const expiredRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: initiator.cookie },
      body: JSON.stringify({ code: 'auth-code-exp', state: expiredState }),
    })
    expect(expiredRes.status).toBe(400)
    expect(await expiredRes.json()).toMatchObject({ data: { reason: 'invalid_state' } })

    // Fresh state signed-out returns 401 not_signed_in and consumes state
    const authRes2 = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/authorize`, {
      method: 'POST',
      headers: { Cookie: initiator.cookie },
    })
    const stateAnon = new URL(((await authRes2.json()) as { url: string }).url).searchParams.get('state')!
    const anonRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'auth-code-anon', state: stateAnon }),
    })
    expect(anonRes.status).toBe(401)
    expect(await anonRes.json()).toMatchObject({ data: { reason: 'not_signed_in' } })

    // Fresh state completed by initiator succeeds
    const authRes3 = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/authorize`, {
      method: 'POST',
      headers: { Cookie: initiator.cookie },
    })
    const stateHappy = new URL(((await authRes3.json()) as { url: string }).url).searchParams.get('state')!
    const happyRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: initiator.cookie },
      body: JSON.stringify({ code: 'auth-code-2', state: stateHappy }),
    })
    expect(happyRes.status).toBe(200)
    expect(tokenCalls).toBe(1)
    expect(lastTokenRequest?.apiKey).toBe('synthetic-maishift-api-key')
    expect(lastTokenRequest?.params.get('grant_type')).toBe('authorization_code')
    expect(lastTokenRequest?.params.get('code')).toBe('auth-code-2')
    expect(lastTokenRequest?.params.get('code_verifier')).toBeTruthy()

    const statusRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/status`, {
      headers: { Cookie: initiator.cookie },
    })
    expect(statusRes.status).toBe(200)
    expect(await statusRes.json()).toEqual({
      connected: true,
      handle: null,
      configured: true,
      oauthConfigured: true,
    })
  })

  it('serializes 5 simultaneous refreshes under FOR UPDATE so a single-use refresh_token is exchanged only once', async () => {
    const user = await signedIn('ms-race@example.com')
    await seedToken(user.id, {
      accessToken: 'expired-access',
      refreshToken: 'single-use-rt-1',
      expiresAt: new Date(Date.now() - 10_000),
    })

    let validRefreshToken: string | null = 'single-use-rt-1'
    let currentAccessToken = 'expired-access'
    let refreshAttempts = 0
    let recordsCalls = 0
    let sessionInvalidated = false

    upstream.handler = async (target, init) => {
      if (target === 'https://maimai.shiftpsh.com/api/oauth/token') {
        refreshAttempts += 1
        // Artificial async delay to force all 5 fibers to race on the DB FOR UPDATE lock
        await new Promise((resolve) => setTimeout(resolve, 40))
        const body = new URLSearchParams(String(await new Response(init?.body).text()))
        const presentedRt = body.get('refresh_token')
        if (sessionInvalidated || presentedRt !== validRefreshToken) {
          sessionInvalidated = true
          validRefreshToken = null
          return Response.json(
            { error: 'invalid_grant', error_description: 'Refresh token reused; session revoked' },
            { status: 400 },
          )
        }
        validRefreshToken = 'single-use-rt-2'
        currentAccessToken = 'rotated-access-2'
        return Response.json({
          access_token: currentAccessToken,
          refresh_token: validRefreshToken,
          expires_in: 3600,
          scope: 'records offline.access',
        })
      }
      if (target.startsWith('https://maimai.shiftpsh.com/api/v1/me/records')) {
        recordsCalls += 1
        const auth = new Headers(init?.headers).get('authorization')
        if (sessionInvalidated || auth !== `Bearer ${currentAccessToken}`) {
          return Response.json({ error: { code: 'invalid_token', message: 'bad token' } }, { status: 401 })
        }
        return Response.json({
          handle: 'racer',
          region: 'jp',
          version: 1,
          syncedAt: '2026-12-07T00:00:00Z',
          records: [],
          best: { new: [], old: [] },
        })
      }
      if (target.startsWith('https://maimai.shiftpsh.com/api/v1/songs')) {
        return Response.json({ region: 'jp', songs: [] })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${getBaseUrl()}/api/v1/io/import/maishift/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: user.cookie },
          body: JSON.stringify({ region: 'jp' }),
        }),
      ),
    )

    for (const res of responses) {
      expect(res.status).toBe(200)
    }
    expect(sessionInvalidated).toBe(false)
    expect(refreshAttempts).toBe(1)
    expect(recordsCalls).toBe(5)

    const row = (
      await pool.query<{ access_token: string; refresh_token: string; handle: string | null }>(
        'SELECT access_token, refresh_token, handle FROM maishift_oauth_tokens WHERE user_id = $1',
        [user.id],
      )
    ).rows[0]
    expect(row).toEqual({
      access_token: 'rotated-access-2',
      refresh_token: 'single-use-rt-2',
      handle: 'racer',
    })
  })

  it('deletes tokens on 4xx invalid_grant refresh, while preserving tokens on 429 and 5xx', async () => {
    const user = await signedIn('ms-err@example.com')

    // 429 preserves row
    await seedToken(user.id, { refreshToken: 'rt-preserve', expiresAt: new Date(Date.now() - 5_000) })
    upstream.handler = async () =>
      Response.json(
        { error: 'slow_down', error_description: 'Too fast' },
        { status: 429, headers: { 'Retry-After': '15' } },
      )

    const rateRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ region: 'jp' }),
    })
    expect(rateRes.status).toBe(429)
    expect(
      (await pool.query('SELECT user_id FROM maishift_oauth_tokens WHERE user_id = $1', [user.id])).rows,
    ).toHaveLength(1)

    // 500 preserves row
    upstream.handler = async () => new Response('upstream failure', { status: 502 })

    const upstreamRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ region: 'jp' }),
    })
    expect(upstreamRes.status).toBe(502)
    expect(
      (await pool.query('SELECT user_id FROM maishift_oauth_tokens WHERE user_id = $1', [user.id])).rows,
    ).toHaveLength(1)

    // 400 invalid_grant deletes row & answers connection_expired
    upstream.handler = async () => Response.json({ error: 'invalid_grant' }, { status: 400 })

    const expiredRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ region: 'jp' }),
    })
    expect(expiredRes.status).toBe(401)
    expect(await expiredRes.json()).toMatchObject({ data: { reason: 'connection_expired' } })
    expect(
      (await pool.query('SELECT user_id FROM maishift_oauth_tokens WHERE user_id = $1', [user.id])).rows,
    ).toHaveLength(0)
  })

  it('caches /api/v1/songs per (apiKey, region) for 6 hours with single-flight deduplication', async () => {
    let jpCalls = 0
    let intlCalls = 0
    upstream.handler = async (target) => {
      if (target === 'https://maimai.shiftpsh.com/api/v1/songs?region=jp') {
        jpCalls += 1
        await new Promise((resolve) => setTimeout(resolve, 25))
        return Response.json({
          region: 'jp',
          songs: [{ id: 1, title: 'Song JP', artist: 'Artist A', type: 'DX', charts: [{ id: 10 }] }],
        })
      }
      if (target === 'https://maimai.shiftpsh.com/api/v1/songs?region=intl') {
        intlCalls += 1
        return Response.json({
          region: 'intl',
          songs: [{ id: 2, title: 'Song INTL', artist: 'Artist B', type: 'STANDARD', charts: [{ id: 20 }] }],
        })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }

    const isolatedRuntime = ManagedRuntime.make(
      Layer.mergeAll(
        Layer.succeed(AppConfig, { ...config, maishift: { apiKey: `songs-key-${randomUUID()}`, clientId: 'c' } }),
        databaseLayer(Effect.sync(() => new pg.Pool({ connectionString: process.env.DATABASE_URL }))),
        HttpClientLive,
      ),
    )
    const [jpA, jpB, jpC, intlA] = await isolatedRuntime
      .runPromise(
        Effect.all([fetchSongs('jp'), fetchSongs('jp'), fetchSongs('jp'), fetchSongs('intl')], {
          concurrency: 'unbounded',
        }),
      )
      .finally(() => isolatedRuntime.dispose())

    expect(jpCalls).toBe(1)
    expect(intlCalls).toBe(1)
    expect(jpA).toEqual(jpB)
    expect(jpB).toEqual(jpC)
    expect(intlA).toHaveLength(1)
  })

  it('handles public profile @handle lookup, privacy/not_found errors, and unconfigured servers', async () => {
    upstream.handler = async (target) => {
      if (target === 'https://maimai.shiftpsh.com/api/v1/profiles/alice/records?region=intl') {
        return Response.json({
          handle: 'alice',
          region: 'intl',
          version: 1,
          syncedAt: '2026-12-07T00:00:00Z',
          records: [],
          best: { new: [], old: [] },
        })
      }
      if (target === 'https://maimai.shiftpsh.com/api/v1/profiles/private_user/records?region=jp') {
        return Response.json({ error: { code: 'not_public', message: 'Profile is private' } }, { status: 403 })
      }
      if (target === 'https://maimai.shiftpsh.com/api/v1/profiles/nobody/records?region=jp') {
        return Response.json({ error: { code: 'not_found', message: 'User not found' } }, { status: 404 })
      }
      if (target.startsWith('https://maimai.shiftpsh.com/api/v1/songs')) {
        return Response.json({ region: 'intl', songs: [] })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }

    const okRes = await fetch(
      `${getBaseUrl()}/api/v1/io/import/maishift/public-records?handle=${encodeURIComponent(' @alice ')}&region=intl`,
    )
    expect(okRes.status).toBe(200)
    expect(await okRes.json()).toMatchObject({ handle: 'alice', region: 'intl' })

    const privRes = await fetch(
      `${getBaseUrl()}/api/v1/io/import/maishift/public-records?handle=private_user&region=jp`,
    )
    expect(privRes.status).toBe(403)
    expect(await privRes.json()).toMatchObject({ data: { reason: 'not_public' } })

    const missRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/public-records?handle=nobody&region=jp`)
    expect(missRes.status).toBe(404)
    expect(await missRes.json()).toMatchObject({ data: { reason: 'not_found' } })

    const badHandleRes = await fetch(
      `${getBaseUrl()}/api/v1/io/import/maishift/public-records?handle=bad/handle&region=jp`,
    )
    expect(badHandleRes.status).toBe(400)
    expect(await badHandleRes.json()).toMatchObject({ data: { reason: 'invalid_handle' } })

    const unconfiguredRuntime = ManagedRuntime.make(
      Layer.mergeAll(
        Layer.succeed(AppConfig, { ...config, maishift: { apiKey: undefined, clientId: undefined } }),
        databaseLayer(Effect.sync(() => new pg.Pool({ connectionString: process.env.DATABASE_URL }))),
        HttpClientLive,
      ),
    )
    try {
      await expect(unconfiguredRuntime.runPromise(fetchPublicRecords('alice', 'jp'))).rejects.toMatchObject({
        _tag: 'MaishiftError',
        reason: 'not_configured',
      })
      await expect(unconfiguredRuntime.runPromise(generateAuthorizationUrl('user-1'))).rejects.toMatchObject({
        _tag: 'MaishiftError',
        reason: 'not_configured',
      })
    } finally {
      await unconfiguredRuntime.dispose()
    }
  })

  it('best-effort revokes on disconnect and account deletion even when upstream revocation fails', async () => {
    const user1 = await signedIn('ms-disc@example.com')
    const user2 = await signedIn('ms-del@example.com')
    await seedToken(user1.id, { refreshToken: 'rt-disc' })
    await seedToken(user2.id, { refreshToken: 'rt-del' })

    const revokedTokens: string[] = []
    upstream.handler = async (target, init) => {
      if (target === 'https://maimai.shiftpsh.com/api/oauth/revoke') {
        const body = new URLSearchParams(String(await new Response(init?.body).text()))
        revokedTokens.push(body.get('token') ?? '')
        return new Response('upstream unavailable', { status: 500 })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }

    const discRes = await fetch(`${getBaseUrl()}/api/v1/io/import/maishift/disconnect`, {
      method: 'POST',
      headers: { Cookie: user1.cookie },
    })
    expect(discRes.status).toBe(200)
    expect(revokedTokens).toContain('rt-disc')
    expect(
      (await pool.query('SELECT user_id FROM maishift_oauth_tokens WHERE user_id = $1', [user1.id])).rows,
    ).toHaveLength(0)

    const delRes = await fetch(`${getBaseUrl()}/api/auth/delete-user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: user2.cookie },
      body: JSON.stringify({ password: 'password123' }),
    })
    expect(delRes.status).toBe(200)
    expect(revokedTokens).toContain('rt-del')
    expect(
      (await pool.query('SELECT user_id FROM maishift_oauth_tokens WHERE user_id = $1', [user2.id])).rows,
    ).toHaveLength(0)
  })
})