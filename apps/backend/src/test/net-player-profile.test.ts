// The player profile of the legacy NET import (meta#88), against the real route, database and shipped index, with a
// synthetic maimai NET: the answer carries only CDN URLs, the vocabulary records every NET file name, and nothing
// about the profile can fail the import. The index match itself is in net-asset-vocabulary.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { pool } from '../db/index'
import { syntheticHomePage, syntheticIcon } from './net-profile-fixtures'
import { createFakeNet } from './server-import-fixtures'
import { getBaseUrl, setupTestServer, teardownTestServer } from './setup'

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

const SEGA_ID = 'profile-fixture-id'
const PASSWORD = 'profile-fixture-password'
const ICON_NAME = 'c0ffee00c0ffee00'

const images = new Map<string, Uint8Array>()

const importNet = async (region: 'jp' | 'intl') => {
  const response = await fetch(`${getBaseUrl()}/api/v1/io/import/maimai-net`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: SEGA_ID, password: PASSWORD, region }),
  })
  const text = await response.text()
  return { status: response.status, text, body: JSON.parse(text) as Record<string, any> }
}

const vocabulary = async () =>
  (
    await pool.query<{
      id: string
      kind: string
      source_key: string
      source_url: string
      cdn_path: string | null
      resolved_by: string | null
      match_attempted_at: Date | null
      seen_count: number
    }>(`SELECT * FROM net_asset_vocabulary ORDER BY kind, source_key`)
  ).rows

const net = (profile: Parameters<typeof createFakeNet>[0]['profile']) => {
  const fake = createFakeNet({ id: SEGA_ID, password: PASSWORD, profile })
  upstream.net = fake.fetch
  return fake
}
const fullProfile = {
  home: (origin: string) => syntheticHomePage(origin, ICON_NAME),
  images,
}

beforeAll(async () => {
  await setupTestServer()
  // the shipped index may shortlist a game asset for a synthetic picture: reading it fails at once, never the real CDN
  process.env.ASSETS_REMOTE_URL = 'http://127.0.0.1:9'
  for (const origin of ['https://maimaidx.jp', 'https://maimaidx-eng.com']) {
    images.set(`${origin}/maimai-mobile/img/Icon/${ICON_NAME}.png`, new Uint8Array(await syntheticIcon(77)))
  }
})

afterAll(async () => {
  delete process.env.ASSETS_REMOTE_URL
  await teardownTestServer()
})

beforeEach(async () => {
  await pool.query('DELETE FROM net_asset_vocabulary')
})

describe('NET import player profile', () => {
  it('answers the name and title, and records the icon it cannot resolve yet', async () => {
    const fake = net(fullProfile)
    const answer = await importNet('intl')
    expect(answer.status).toBe(200)
    expect(answer.body.recentRecords).toEqual([])
    expect(answer.body.playerProfile).toEqual({
      name: 'ＳＹＮＴＨ☆',
      title: { text: 'シンセティック', rarity: 'gold' },
    })
    // the profile is read after the records
    const calls = fake.calls.map((call) => call.replace(/^GET /, ''))
    expect(calls.indexOf('https://maimaidx-eng.com/maimai-mobile/home/')).toBeGreaterThan(
      calls.findLastIndex((call) => call.includes('/record')),
    )

    const rows = await vocabulary()
    expect(rows).toMatchObject([
      {
        kind: 'icon',
        source_key: ICON_NAME,
        source_url: `https://maimaidx-eng.com/maimai-mobile/img/Icon/${ICON_NAME}.png`,
        cdn_path: null,
        resolved_by: null,
        seen_count: 1,
      },
    ])
    // the nameplate page is not read until its markup is confirmed on a real account
    expect(calls.filter((call) => call.includes('/collection/'))).toEqual([])
    for (const row of rows) {
      expect(row.id).toMatch(/^dpa_[a-z0-9]{16}$/)
      // tried once against the index; the next try waits 6 hours
      expect(row.match_attempted_at).toBeInstanceOf(Date)
    }
  })

  it('answers only CDN URLs once the operator resolved them, without fetching the images again', async () => {
    net(fullProfile)
    await importNet('intl')
    await pool.query(
      `UPDATE net_asset_vocabulary SET cdn_path = 'assetbundle/net-icon/' || id || '.png', resolved_by = 'operator_match',
         resolved_at = now()`,
    )
    const iconId = (await vocabulary())[0]!.id

    const fake = net(fullProfile)
    const answer = await importNet('jp')
    expect(answer.body.playerProfile).toEqual({
      name: 'ＳＹＮＴＨ☆',
      title: { text: 'シンセティック', rarity: 'gold' },
      iconUrl: `https://shama.dxrating.net/assetbundle/net-icon/${iconId}.png`,
    })
    for (const leak of [ICON_NAME, 'maimai-mobile/img', 'ui_icon']) expect(answer.text).not.toContain(leak)
    expect(fake.calls.filter((call) => call.includes('/maimai-mobile/img/'))).toEqual([])
    // a JP login ends on the home page: the profile reuses it rather than reading it again
    expect(fake.calls.filter((call) => call === 'GET https://maimaidx.jp/maimai-mobile/home/')).toHaveLength(1)
    expect((await vocabulary()).map((row) => row.seen_count)).toEqual([2])
  })

  it('keeps the name and title when matching the icon runs out of time, and lets the next import try again', async () => {
    const healthy = net(fullProfile)
    // maimai NET never answers the image (until the request is aborted)
    upstream.net = (input, init) =>
      input.includes('/maimai-mobile/img/')
        ? new Promise<Response>((_, reject) =>
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
          )
        : healthy.fetch(input, init)
    const answer = await importNet('intl')
    expect(answer.status).toBe(200)
    expect(answer.body.playerProfile).toEqual({
      name: 'ＳＹＮＴＨ☆',
      title: { text: 'シンセティック', rarity: 'gold' },
    })
    const [row] = await vocabulary()
    expect(row).toMatchObject({ source_key: ICON_NAME, cdn_path: null, match_attempted_at: null })
  }, 20_000)

  it('still imports, without a profile, when maimai NET shows none or its pages fail', async () => {
    net(undefined)
    const empty = await importNet('jp')
    expect(empty.status).toBe(200)
    expect(empty.body).toEqual({ recentRecords: [], musicRecords: [] })

    const healthy = createFakeNet({ id: SEGA_ID, password: PASSWORD })
    upstream.net = async (input, init) =>
      input.endsWith('/maimai-mobile/home/')
        ? new Response('server error', { status: 500, headers: { 'Content-Type': 'text/html' } })
        : healthy.fetch(input, init)
    const failing = await importNet('intl')
    expect(failing.status).toBe(200)
    expect(failing.body.playerProfile).toBeUndefined()
    expect(await vocabulary()).toEqual([])
  })
})