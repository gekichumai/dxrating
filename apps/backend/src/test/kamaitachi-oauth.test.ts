import { randomUUID } from 'node:crypto'
import { Effect, Layer, ManagedRuntime } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

vi.hoisted(() => {
  process.env.KAMAITACHI_CLIENT_ID = 'test-tachi-client-id'
  process.env.KAMAITACHI_CLIENT_SECRET = 'test-tachi-client-secret'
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
import { HttpClientLive } from '../services/http-client'
import { fetchPublicRecords, generateAuthorizationUrl } from '../services/kamaitachi'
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

async function signedIn(email: string, name = 'Tachi Tester') {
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
  overrides: { accessToken?: string; tachiUserId?: string; tachiUsername?: string | null } = {},
) {
  await pool.query(
    `INSERT INTO kamaitachi_oauth_tokens (user_id, access_token, tachi_user_id, tachi_username)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id) DO UPDATE SET
       access_token = EXCLUDED.access_token,
       tachi_user_id = EXCLUDED.tachi_user_id,
       tachi_username = EXCLUDED.tachi_username`,
    [
      userId,
      overrides.accessToken ?? 'tachi-token-1',
      overrides.tachiUserId ?? '42',
      overrides.tachiUsername ?? 'tachi_player',
    ],
  )
}

describe('Kamaitachi OAuth & public profile integration', () => {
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

  it('uses clientID + context in authorize URL, reads context on callback, and exchanges code + users/me', async () => {
    const user = await signedIn('tachi-auth@example.com')

    const statusBefore = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/status`, {
      headers: { Cookie: user.cookie },
    })
    expect(statusBefore.status).toBe(200)
    expect(await statusBefore.json()).toEqual({
      connected: false,
      userId: null,
      username: null,
      oauthConfigured: true,
    })

    const authRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/authorize`, {
      method: 'POST',
      headers: { Cookie: user.cookie },
    })
    expect(authRes.status).toBe(200)
    const { url } = (await authRes.json()) as { url: string }
    const authUrl = new URL(url)
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe('https://kamai.tachi.ac/oauth/request-auth')
    expect(authUrl.searchParams.get('clientID')).toBe('test-tachi-client-id')
    expect(authUrl.searchParams.get('client_id')).toBeNull()
    expect(authUrl.searchParams.get('state')).toBeNull()
    const state = authUrl.searchParams.get('context')!
    expect(state.length).toBeGreaterThan(10)

    // Direct Hono callback route accepts Tachi's `context` query param and redirects with `state`
    const cbRes = await fetch(
      `${getBaseUrl()}/api/v1/io/import/kamaitachi/oauth_callback?code=tachi-code-1&context=${encodeURIComponent(state)}`,
      { redirect: 'manual' },
    )
    expect(cbRes.status).toBe(302)
    const cbTarget = new URL(cbRes.headers.get('location')!)
    expect(cbTarget.pathname).toBe('/io/import/kamaitachi/oauth_callback')
    expect(cbTarget.searchParams.get('code')).toBe('tachi-code-1')
    expect(cbTarget.searchParams.get('state')).toBe(state)

    const errCbRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/oauth_callback?error=denied`, {
      redirect: 'manual',
    })
    expect(errCbRes.status).toBe(302)
    expect(new URL(errCbRes.headers.get('location')!).searchParams.get('status')).toBe('error')

    let exchangedBody: Record<string, unknown> | undefined
    const meAuthHeaders: (string | null)[] = []
    upstream.handler = async (target, init) => {
      if (target === 'https://kamai.tachi.ac/api/v1/oauth/token') {
        exchangedBody = JSON.parse(await new Response(init?.body).text())
        return Response.json({
          success: true,
          body: { userID: 777, token: 'tachi-access-777', permissions: { submit_score: false } },
        })
      }
      if (target === 'https://kamai.tachi.ac/api/v1/users/me') {
        meAuthHeaders.push(new Headers(init?.headers).get('authorization'))
        return Response.json({
          success: true,
          body: { id: 777, username: 'tachi_me' },
        })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }

    const completeRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ code: 'tachi-code-1', state }),
    })
    expect(completeRes.status).toBe(200)
    expect(meAuthHeaders).toEqual(['Bearer tachi-access-777'])
    expect(await completeRes.json()).toEqual({ success: true })
    expect(exchangedBody).toEqual({
      client_id: 'test-tachi-client-id',
      client_secret: 'test-tachi-client-secret',
      grant_type: 'authorization_code',
      redirect_uri: `${config.auth.url.replace(/\/$/, '')}/api/v1/io/import/kamaitachi/oauth_callback`,
      code: 'tachi-code-1',
    })

    const statusAfter = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/status`, {
      headers: { Cookie: user.cookie },
    })
    expect(await statusAfter.json()).toEqual({
      connected: true,
      userId: '777',
      username: 'tachi_me',
      oauthConfigured: true,
    })
  })

  it('rejects unauthenticated and mismatched-session callbacks and burns single-use state', async () => {
    const owner = await signedIn('tachi-owner@example.com')
    const intruder = await signedIn('tachi-intruder@example.com')

    const makeState = async () => {
      const res = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/authorize`, {
        method: 'POST',
        headers: { Cookie: owner.cookie },
      })
      return new URL(((await res.json()) as { url: string }).url).searchParams.get('context')!
    }

    const s1 = await makeState()
    const anonRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'c1', state: s1 }),
    })
    expect(anonRes.status).toBe(401)
    expect(await anonRes.json()).toMatchObject({ data: { reason: 'not_signed_in' } })

    const s2 = await makeState()
    const intruderRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: intruder.cookie },
      body: JSON.stringify({ code: 'c2', state: s2 }),
    })
    expect(intruderRes.status).toBe(403)
    expect(await intruderRes.json()).toMatchObject({ data: { reason: 'session_mismatch' } })

    const replayOwner = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ code: 'c2', state: s2 }),
    })
    expect(replayOwner.status).toBe(400)
    expect(await replayOwner.json()).toMatchObject({ data: { reason: 'invalid_state' } })
  })

  it('fetches authenticated PBs, maps 401/403 to connection_expired and deletes stored token, and disconnects cleanly', async () => {
    const user = await signedIn('tachi-start@example.com')
    await seedToken(user.id, { accessToken: 'tachi-at-1', tachiUserId: '88', tachiUsername: 'alice' })

    const pbsAuthHeaders: (string | null)[] = []
    upstream.handler = async (target, init) => {
      if (target === 'https://kamai.tachi.ac/api/v1/users/88/games/maimaidx/pbs/all') {
        pbsAuthHeaders.push(new Headers(init?.headers).get('authorization'))
        return Response.json({
          success: true,
          body: {
            pbs: [
              {
                chartID: 'c1',
                songID: 1,
                scoreData: { percent: 100.5, lamp: 'ALL PERFECT' },
                isPrimary: true,
              },
            ],
            charts: [
              {
                chartID: 'c1',
                songID: 1,
                difficulty: 'DX Master',
                level: '13',
                levelNum: 13.2,
                isPrimary: true,
                data: { inGameID: 10181 },
              },
            ],
            songs: [{ id: 1, title: 'Song', artist: 'Artist', altTitles: [] }],
          },
        })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }

    const startRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/start`, {
      method: 'POST',
      headers: { Cookie: user.cookie },
    })
    expect(pbsAuthHeaders).toEqual(['Bearer tachi-at-1'])
    expect(startRes.status).toBe(200)
    expect(await startRes.json()).toMatchObject({
      userId: '88',
      username: 'alice',
      pbs: [{ chartID: 'c1' }],
      charts: [{ chartID: 'c1' }],
      songs: [{ id: 1 }],
    })

    // 401/403 from Kamaitachi deletes stored token and returns connection_expired
    upstream.handler = async () => Response.json({ success: false, description: 'Invalid token' }, { status: 401 })

    const expiredRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/start`, {
      method: 'POST',
      headers: { Cookie: user.cookie },
    })
    expect(expiredRes.status).toBe(401)
    expect(await expiredRes.json()).toMatchObject({ data: { reason: 'connection_expired' } })
    expect(
      (await pool.query('SELECT user_id FROM kamaitachi_oauth_tokens WHERE user_id = $1', [user.id])).rows,
    ).toHaveLength(0)

    // Re-seed and disconnect
    await seedToken(user.id)
    const discRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/disconnect`, {
      method: 'POST',
      headers: { Cookie: user.cookie },
    })
    expect(discRes.status).toBe(200)
    expect(
      (await pool.query('SELECT user_id FROM kamaitachi_oauth_tokens WHERE user_id = $1', [user.id])).rows,
    ).toHaveLength(0)
  })

  it('handles publicRecords lookups, 404 has-not-played vs does-not-exist, 403 private, and unconfigured OAuth', async () => {
    upstream.handler = async (target) => {
      if (target === 'https://kamai.tachi.ac/api/v1/users/alice/games/maimaidx/pbs/all') {
        return Response.json({
          success: true,
          body: { pbs: [], charts: [], songs: [] },
        })
      }
      if (target === 'https://kamai.tachi.ac/api/v1/users/noplay/games/maimaidx/pbs/all') {
        return Response.json({ success: false, description: 'This user has not played maimaidx yet!' }, { status: 404 })
      }
      if (target === 'https://kamai.tachi.ac/api/v1/users/ghost/games/maimaidx/pbs/all') {
        return Response.json({ success: false, description: 'This user does not exist.' }, { status: 404 })
      }
      if (target === 'https://kamai.tachi.ac/api/v1/users/private_u/games/maimaidx/pbs/all') {
        return Response.json({ success: false, description: 'Private profile' }, { status: 403 })
      }
      if (target === 'https://kamai.tachi.ac/api/v1/users/tachi_v3/games/maimaidx/pbs/all') {
        return Response.json({
          success: true,
          body: {
            pbs: [
              {
                chartID: 'c-v3',
                songID: 'S19d35e0d556b5cb4879',
                scoreData: { percent: 100.75, lamp: 'ALL PERFECT+' },
                isPrimary: true,
              },
            ],
            charts: [
              {
                chartID: 'c-v3',
                song: { id: 'S19d35e0d556b5cb4879', title: 'Song', artist: 'Artist', altTitles: [] },
                difficulty: 'DX Master',
                level: '13+',
                levelNum: 13.7,
                isPrimary: true,
                data: { inGameID: 10030 },
              },
            ],
            songs: [{ id: 'S19d35e0d556b5cb4879', title: 'Song', artist: 'Artist', altTitles: [] }],
          },
        })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }

    const okRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/public-records?user=alice`)
    expect(okRes.status).toBe(200)
    expect(await okRes.json()).toMatchObject({ userId: 'alice', username: 'alice', pbs: [] })

    // Live Tachi v3 wire format uses opaque string songIDs and chart.song instead of numeric chart.songID
    const v3Res = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/public-records?user=tachi_v3`)
    expect(v3Res.status).toBe(200)
    expect(await v3Res.json()).toMatchObject({
      userId: 'tachi_v3',
      username: 'tachi_v3',
      pbs: [{ chartID: 'c-v3', songID: 'S19d35e0d556b5cb4879' }],
      charts: [{ chartID: 'c-v3', song: { id: 'S19d35e0d556b5cb4879', title: 'Song' } }],
      songs: [{ id: 'S19d35e0d556b5cb4879', title: 'Song' }],
    })

    const noPlayRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/public-records?user=noplay`)
    expect(noPlayRes.status).toBe(200)
    expect(await noPlayRes.json()).toMatchObject({ userId: 'noplay', pbs: [], charts: [], songs: [] })

    const missRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/public-records?user=ghost`)
    expect(missRes.status).toBe(404)
    expect(await missRes.json()).toMatchObject({ data: { reason: 'not_found' } })

    const privRes = await fetch(`${getBaseUrl()}/api/v1/io/import/kamaitachi/public-records?user=private_u`)
    expect(privRes.status).toBe(403)
    expect(await privRes.json()).toMatchObject({ data: { reason: 'not_public' } })

    const badRes = await fetch(
      `${getBaseUrl()}/api/v1/io/import/kamaitachi/public-records?user=${encodeURIComponent('bad/user')}`,
    )
    expect(badRes.status).toBe(400)
    expect(await badRes.json()).toMatchObject({ data: { reason: 'invalid_handle' } })

    // Even when OAuth is unconfigured, publicRecords works while authorize rejects with not_configured
    const unconfiguredRuntime = ManagedRuntime.make(
      Layer.mergeAll(
        Layer.succeed(AppConfig, { ...config, kamaitachi: { clientId: undefined, clientSecret: undefined } }),
        databaseLayer(Effect.sync(() => new pg.Pool({ connectionString: process.env.DATABASE_URL }))),
        HttpClientLive,
      ),
    )
    try {
      await expect(unconfiguredRuntime.runPromise(generateAuthorizationUrl(`u-${randomUUID()}`))).rejects.toMatchObject(
        {
          _tag: 'KamaitachiError',
          reason: 'not_configured',
        },
      )
      const pubResult = await unconfiguredRuntime.runPromise(fetchPublicRecords('alice'))
      expect(pubResult).toMatchObject({ userId: 'alice', username: 'alice', pbs: [] })
    } finally {
      await unconfiguredRuntime.dispose()
    }
  })
})