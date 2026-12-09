import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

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

import { cleanDatabase, getBaseUrl, setupTestServer, teardownTestServer } from './setup'

let pool: pg.Pool

describe('POST /api/v1/io/import/maimai-net/resolve-icon', () => {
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
    await pool.query(`DELETE FROM net_asset_vocabulary`)
    upstream.handler = undefined
  })

  it('returns the resolved CDN URL when the NET iconKey is resolved in net_asset_vocabulary', async () => {
    await pool.query(
      `INSERT INTO net_asset_vocabulary (id, kind, source_key, source_url, cdn_path, resolved_by, resolved_at)
       VALUES ('dpa_test000000000001', 'icon', 'abc123_XYZ-1', 'https://maimaidx.jp/maimai-mobile/img/Icon/abc123_XYZ-1.png', 'assetbundle/icon/ui_icon_000001.png', 'index', now())
       ON CONFLICT (kind, source_key) DO UPDATE SET cdn_path = EXCLUDED.cdn_path, resolved_by = EXCLUDED.resolved_by, resolved_at = EXCLUDED.resolved_at`,
    )

    const res = await fetch(`${getBaseUrl()}/api/v1/io/import/maimai-net/resolve-icon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ region: 'jp', iconKey: 'abc123_XYZ-1' }),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      iconUrl: 'https://shama.dxrating.net/assetbundle/icon/ui_icon_000001.png',
    })
  })

  it('returns { iconUrl: null } when neither vocabulary nor NET icon resolves', async () => {
    upstream.handler = async (target) => {
      if (target.startsWith('https://maimaidx.jp/maimai-mobile/img/Icon/')) {
        return new Response('missing', { status: 404 })
      }
      throw new Error(`Unexpected upstream URL: ${target}`)
    }

    const res = await fetch(`${getBaseUrl()}/api/v1/io/import/maimai-net/resolve-icon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ region: 'jp', iconKey: 'missing999' }),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ iconUrl: null })

    const sighting = await pool.query<{ source_key: string }>(
      `SELECT source_key FROM net_asset_vocabulary WHERE kind = 'icon' AND source_key = 'missing999'`,
    )
    expect(sighting.rows).toHaveLength(1)
  })

  it('validates region and iconKey format', async () => {
    const res = await fetch(`${getBaseUrl()}/api/v1/io/import/maimai-net/resolve-icon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ region: 'intl', iconKey: '../bad.png' }),
    })
    expect(res.status).toBe(400)
  })
})