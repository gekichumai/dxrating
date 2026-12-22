import { Effect } from 'effect'
import pg from 'pg'
import { Agent } from 'undici'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const { upstream } = vi.hoisted(() => ({
  upstream: {
    net: undefined as undefined | ((url: string, init?: RequestInit & { dispatcher?: unknown }) => Promise<Response>),
    lastDispatcher: undefined as unknown,
  },
}))

vi.mock('undici', async (original) => {
  const actual = await original<typeof import('undici')>()
  return {
    ...actual,
    fetch: (input: unknown, init?: RequestInit & { dispatcher?: unknown }) => {
      upstream.lastDispatcher = init?.dispatcher
      return upstream.net
        ? upstream.net(String(input), init)
        : Promise.reject(new Error(`Unexpected maimai NET fetch: ${String(input)}`))
    },
  }
})

import type { NetAssetReference } from '../lib/functions/parsePlayerProfile'
import { runApp } from '../runtime'
import { assetPath, decodeNetAssetIndex, packIndexEntries } from '../services/net-assets/asset-index'
import { fingerprint } from '../services/net-assets/fingerprint'
import { resolveVerifiedNetAssetOutcome } from '../services/net-assets/vocabulary'
import { asServedByNet, syntheticIcon } from './net-profile-fixtures'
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
    upstream.net = undefined
    upstream.lastDispatcher = undefined
  })

  it('returns the resolved CDN URL when the NET iconKey is resolved in net_asset_vocabulary without calling NET', async () => {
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

  it('fetches via the NET TLS Agent and writes no vocabulary rows when NET answers 404', async () => {
    upstream.net = async (target) => {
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
    expect(upstream.lastDispatcher).toBeInstanceOf(Agent)

    const sighting = await pool.query<{ source_key: string }>(
      `SELECT source_key FROM net_asset_vocabulary WHERE kind = 'icon' AND source_key = 'missing999'`,
    )
    expect(sighting.rows).toHaveLength(0)
  })

  it('writes no vocabulary rows on unverified mismatch and persists only verified index matches', async () => {
    const hosted = new Map([
      [assetPath('icon', 777), await syntheticIcon(77)],
      [assetPath('icon', 778), await syntheticIcon(78)],
    ])
    const index = decodeNetAssetIndex({
      source: 'synthetic',
      icon: packIndexEntries('icon', [
        [777, await fingerprint(hosted.get(assetPath('icon', 777))!, 'icon')],
        [778, await fingerprint(hosted.get(assetPath('icon', 778))!, 'icon')],
      ]),
      plate: packIndexEntries('plate', []),
    })
    const loadHostedAsset = (path: string) =>
      Effect.sync(() => {
        const buf = hosted.get(path)
        return buf ? new Uint8Array(buf) : undefined
      })

    const unverifiedAsset: NetAssetReference = {
      kind: 'icon',
      sourceKey: 'unmatched_public_key',
      sourceUrl: 'https://maimaidx.jp/maimai-mobile/img/Icon/unmatched_public_key.png',
    }
    const unmatchedBytes = new Uint8Array(await asServedByNet(await syntheticIcon(12)))
    const noMatchOutcome = await runApp(
      resolveVerifiedNetAssetOutcome(unverifiedAsset, {
        index,
        loadNetImage: () => Effect.succeed(unmatchedBytes),
        loadHostedAsset,
      }),
    )
    expect(noMatchOutcome.outcome).toBe('no-candidate')
    expect(noMatchOutcome.url).toBeUndefined()
    expect(await pool.query('SELECT source_key FROM net_asset_vocabulary')).toMatchObject({ rows: [] })

    const verifiedAsset: NetAssetReference = {
      kind: 'icon',
      sourceKey: 'verified_public_key',
      sourceUrl: 'https://maimaidx.jp/maimai-mobile/img/Icon/verified_public_key.png',
    }
    const matchedBytes = new Uint8Array(await asServedByNet(hosted.get(assetPath('icon', 777))!))
    const matchOutcome = await runApp(
      resolveVerifiedNetAssetOutcome(verifiedAsset, {
        index,
        loadNetImage: () => Effect.succeed(matchedBytes),
        loadHostedAsset,
      }),
    )
    expect(matchOutcome).toEqual({
      outcome: 'matched',
      url: 'https://shama.dxrating.net/assetbundle/icon/ui_icon_000777.png',
    })

    const rows = (
      await pool.query<{ source_key: string; cdn_path: string | null; resolved_by: string | null }>(
        `SELECT source_key, cdn_path, resolved_by FROM net_asset_vocabulary ORDER BY source_key`,
      )
    ).rows
    expect(rows).toEqual([
      {
        source_key: 'verified_public_key',
        cdn_path: 'assetbundle/icon/ui_icon_000777.png',
        resolved_by: 'index',
      },
    ])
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