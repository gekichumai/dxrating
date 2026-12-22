// Every maimai NET import route answers the same import (runNetImport): the same failure code for maimai NET's
// maintenance page and a refused login, and the player profile. Each incident of this class was one route answering
// differently: #706 (POST /io/import/maimai-net let maintenance through as a bare 500 while the SSE route sent its
// code) and #709 (only that route answered the player profile). Against the real routes and database with a fake
// maimai NET behind undici; the maintenance page is recorded from maimai NET.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test'

// config.ts reads the environment once, at import
vi.hoisted(() => {
  process.env.CLOUD_SAVE_MODE = 'allowlist'
  process.env.SERVER_IMPORTS = 'on'
})

const { upstream } = vi.hoisted(() => ({
  upstream: { net: undefined as undefined | ((input: string, init?: RequestInit) => Promise<Response>) },
}))
vi.mock('undici', async (original) => {
  const actual = await original<typeof import('undici')>()
  return {
    ...actual,
    fetch: (input: unknown, init?: RequestInit) =>
      upstream.net ? upstream.net(String(input), init) : Promise.reject(new Error('Unexpected maimai NET request')),
  }
})

import { api, publishSnapshotCatalog, session } from './cloud-save-helpers'
import { syntheticHomePage } from './net-profile-fixtures'
import { createFakeNet, parseSse, postNetImport } from './server-import-fixtures'
import { getBaseUrl, setupTestServer, teardownTestServer } from './setup'

const SEGA_ID = 'entry-points-fixture-id'
const PASSWORD = 'entry-points-fixture-password'
const emergencyPage = readFileSync(
  join(__dirname, '../lib/functions/__fixtures__/jp-emergency-maintenance.html'),
  'utf8',
)

/** What a route answered, in its own transport: the failure's code (and HTTP status), or the player profile */
interface Answer {
  readonly status: number
  readonly code?: string
  readonly playerProfile?: unknown
}

const postJson = async (path: string, body: unknown) => {
  const response = await fetch(`${getBaseUrl()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept-Language': 'en' },
    body: JSON.stringify(body),
  })
  return { status: response.status, text: await response.text() }
}

const fromSse = (status: number, text: string): Answer => {
  const events = parseSse(text)
  const error = events.find((event) => event.event === 'error')
  if (error) return { status, code: error.data.code }
  const done = events.find((event) => event.event === 'data' || event.event === 'done')
  return { status, playerProfile: done?.data.playerProfile }
}

let pool: pg.Pool
let cloudSave: { cookie: string; saveId: string }

/** Every route that runs a maimai NET import, as `(password) => what it answered` */
const ENTRY_POINTS: Record<string, (password: string) => Promise<Answer>> = {
  'POST /api/v1/io/import/maimai-net (oRPC)': async (password) => {
    const { status, text } = await postJson('/api/v1/io/import/maimai-net', { id: SEGA_ID, password, region: 'jp' })
    const body = JSON.parse(text)
    return status === 200 ? { status, playerProfile: body.playerProfile } : { status, code: body.data?.code }
  },
  'POST /functions/fetch-net-records/v1/:region (SSE)': async (password) => {
    const { status, text } = await postJson('/functions/fetch-net-records/v1/jp', { id: SEGA_ID, password })
    return fromSse(status, text)
  },
  'POST /functions/fetch-net-records/v0 (JSON)': async (password) => {
    const { status, text } = await postJson('/functions/fetch-net-records/v0', { id: SEGA_ID, password, region: 'jp' })
    const body = JSON.parse(text)
    return status === 200 ? { status, playerProfile: body.playerProfile } : { status, code: body.code }
  },
  'POST /api/v1/saves/:id/imports/maimai-net (cloud save job)': async (password) => {
    const { status, text } = await postNetImport(cloudSave.cookie, cloudSave.saveId, {
      idempotencyKey: `entry-points-${randomUUID()}`,
      trigger: 'user',
      region: 'jp',
      id: SEGA_ID,
      password,
    })
    return fromSse(status, text)
  },
}

/** Routes whose failures are HTTP statuses; the streamed ones answer 200 and send the code as an event */
const HTTP_STATUS_ROUTES = new Set([
  'POST /api/v1/io/import/maimai-net (oRPC)',
  'POST /functions/fetch-net-records/v0 (JSON)',
])

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  await setupTestServer()
  // a cloud save job merges what it read against the published catalog
  await publishSnapshotCatalog(pool)
  // the shipped index may shortlist a game asset for the synthetic icon: reading it fails at once, never the real CDN
  process.env.ASSETS_REMOTE_URL = 'http://127.0.0.1:9'
  const user = await session(pool, `net-entry-points-${randomUUID().slice(0, 8)}@example.com`)
  const save = await api(user.cookie, 'POST', '/saves', { name: 'JP', region: 'jp' })
  expect(save.status).toBe(200)
  cloudSave = { cookie: user.cookie, saveId: save.body.id as string }
})

afterAll(async () => {
  delete process.env.ASSETS_REMOTE_URL
  await pool.query('DROP SCHEMA IF EXISTS dxdata CASCADE')
  await pool.end()
  await teardownTestServer()
})

describe.each(Object.entries(ENTRY_POINTS))('the NET import route %s', (route, importNet) => {
  it("answers maimai NET's maintenance page with NET_MAINTENANCE", async () => {
    upstream.net = async () =>
      new Response(emergencyPage, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    const answer = await importNet(PASSWORD)
    expect(answer).toMatchObject({ code: 'NET_MAINTENANCE', status: HTTP_STATUS_ROUTES.has(route) ? 503 : 200 })
  })

  it('answers a refused login with INVALID_CREDENTIALS', async () => {
    upstream.net = createFakeNet({ id: SEGA_ID, password: PASSWORD }).fetch
    const answer = await importNet('wrong-fixture-password')
    expect(answer).toMatchObject({
      code: 'INVALID_CREDENTIALS',
      status: HTTP_STATUS_ROUTES.has(route) ? 400 : 200,
    })
  })

  it("answers the player's profile from the home page", async () => {
    upstream.net = createFakeNet({
      id: SEGA_ID,
      password: PASSWORD,
      friendCode: '9012345678901',
      profile: { home: (origin) => syntheticHomePage(origin) },
    }).fetch
    const answer = await importNet(PASSWORD)
    expect(answer).toMatchObject({
      status: 200,
      playerProfile: { name: 'ＳＹＮＴＨ☆', title: { text: 'シンセティック', rarity: 'gold' } },
    })
  }, 20_000)
})