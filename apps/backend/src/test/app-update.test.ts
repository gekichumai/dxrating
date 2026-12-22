// The app update policy (gekichumai/dxrating-ios#244): the public read. The operator CLI is the only writer, so these
// tests write rows directly, including ones the CLI would refuse.
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import { cleanDatabase, getBaseUrl, setupTestServer, teardownTestServer } from './setup'

describe('App update policy', () => {
  let pool: pg.Pool

  const store = async (fields: Record<string, unknown>) => {
    const values = {
      latest_version: '0.6.0',
      minimum_version: null,
      store_url: null,
      summary: { en: 'Faster imports', ja: 'インポートが速くなりました' },
      changelog_markdown: { en: '## 0.6.0\n\n- Faster imports' },
      ...fields,
    }
    await pool.query(
      `INSERT INTO app_update_policies (platform, latest_version, minimum_version, store_url, summary, changelog_markdown, updated_by)
       VALUES ('ios', $1, $2, $3, $4, $5, 'test')
       ON CONFLICT (platform) DO UPDATE SET latest_version = $1, minimum_version = $2, store_url = $3, summary = $4,
         changelog_markdown = $5, updated_at = now()`,
      [
        values.latest_version,
        values.minimum_version,
        values.store_url,
        JSON.stringify(values.summary),
        JSON.stringify(values.changelog_markdown),
      ],
    )
  }

  const policy = async () => {
    const res = await fetch(`${getBaseUrl()}/api/v1/app-update/ios`)
    expect(res.status).toBe(200)
    return res.json()
  }

  beforeAll(async () => {
    await setupTestServer()
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  })
  afterAll(async () => {
    await pool.end()
    await teardownTestServer()
  })
  beforeEach(async () => {
    await cleanDatabase()
  })

  it('announces nothing and forces nothing without a stored policy, cacheable at the edge', async () => {
    const res = await fetch(`${getBaseUrl()}/api/v1/app-update/ios`, { headers: { Origin: 'https://dxrating.net' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBeNull()
    expect(res.headers.get('Cache-Control')).toBe('public, no-cache')
    expect(res.headers.get('CDN-Cache-Control')).toMatch(/^public, max-age=60, stale-while-revalidate=/)
    expect(res.headers.get('Cache-Tag')).toBe('app-update')
    const body = await res.json()
    expect(body).toEqual({
      platform: 'ios',
      latestVersion: null,
      minimumVersion: null,
      storeUrl: 'https://apps.apple.com/app/id6797069834',
      summary: {},
      changelogMarkdown: {},
      locales: { supported: expect.arrayContaining(['en', 'ja', 'zh-Hant']), fallbacks: expect.any(Object) },
      updatedAt: null,
    })

    const revalidated = await fetch(`${getBaseUrl()}/api/v1/app-update/ios`, {
      headers: { 'If-None-Match': res.headers.get('ETag')! },
    })
    expect(revalidated.status).toBe(304)
    expect(revalidated.headers.get('Cache-Tag')).toBe('app-update')
  })

  it('serves the stored policy at once after a change', async () => {
    await store({})
    expect(await policy()).toMatchObject({
      latestVersion: '0.6.0',
      minimumVersion: null,
      summary: { en: 'Faster imports', ja: 'インポートが速くなりました' },
      changelogMarkdown: { en: '## 0.6.0\n\n- Faster imports' },
      updatedAt: expect.any(String),
    })

    await store({
      latest_version: '0.6.1',
      minimum_version: '0.6.1',
      store_url: 'https://apps.apple.com/jp/app/id6797069834',
    })
    expect(await policy()).toMatchObject({
      latestVersion: '0.6.1',
      minimumVersion: '0.6.1',
      storeUrl: 'https://apps.apple.com/jp/app/id6797069834',
    })
  })

  it('answers a broken stored policy with the safe default, not a 500 or a forced update', async () => {
    for (const fields of [
      { minimum_version: '0.7.0' },
      { latest_version: '0.6', minimum_version: '0.6' },
      { latest_version: null, minimum_version: '0.5.0' },
      { store_url: 'http://example.com' },
      { summary: ['not', 'a', 'map'] },
    ]) {
      await store(fields)
      expect(await policy(), JSON.stringify(fields)).toMatchObject({ latestVersion: null, minimumVersion: null })
    }
  })

  it('refuses an unknown platform as a client error', async () => {
    const res = await fetch(`${getBaseUrl()}/api/v1/app-update/android`)
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)
  })

  it('is in the public API reference', async () => {
    const spec = await (await fetch(`${getBaseUrl()}/spec.json`)).json()
    expect(spec.paths['/app-update/{platform}'].get.tags).toEqual(['App Update'])
    expect(spec.paths['/app-update/{platform}'].get.security).toEqual([])
  })
})