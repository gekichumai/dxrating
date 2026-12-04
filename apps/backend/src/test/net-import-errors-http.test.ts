// gekichumai/dxrating-ios#242: the NET import route answers maimai NET's failures with their own status, a stable
// `data.code` and a localized sentence, never a bare 500 "Internal Server Error". Against the real route with a
// synthetic maimai NET (no SEGA request, no real account).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { URLS } from '../lib/functions/URLS'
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

const SEGA_ID = 'errors-fixture-id'
const PASSWORD = 'errors-fixture-password'
const scheduledPage = readFileSync(
  join(__dirname, '../lib/functions/__synthetic__/jp-scheduled-maintenance.html'),
  'utf8',
)
const emergencyPage = readFileSync(
  join(__dirname, '../lib/functions/__fixtures__/jp-emergency-maintenance.html'),
  'utf8',
)

const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
const redirect = (location: string) => new Response(null, { status: 302, headers: { Location: location } })

const importNet = async (region: 'jp' | 'intl', { password = PASSWORD, language = 'ja-JP' } = {}) => {
  const response = await fetch(`${getBaseUrl()}/api/v1/io/import/maimai-net`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept-Language': language },
    body: JSON.stringify({ id: SEGA_ID, password, region }),
  })
  const text = await response.text()
  return { status: response.status, headers: response.headers, text, body: JSON.parse(text) as Record<string, any> }
}

/** A maimai NET whose every page is `answer`, as during maintenance */
const downNet = (answer: () => Response) => {
  upstream.net = async () => answer()
}

beforeAll(setupTestServer)
afterAll(teardownTestServer)
beforeEach(() => {
  upstream.net = undefined
})

describe('NET import failures', () => {
  it.each([
    ['the daily maintenance page', () => html(scheduledPage)],
    ['the emergency maintenance page (503)', () => html(emergencyPage, 503)],
    ['a redirect to the maintenance page', () => redirect('https://maimaidx.jp/maimai-mobile/maintenance/')],
  ])('answers 503 NET_MAINTENANCE for %s', async (_, answer) => {
    // 12:00 JST, outside the daily window: the end is unknown, so no retryAfter and no Retry-After (the pinned-clock
    // case below covers the window). Only Date is faked, so I/O still runs.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-30T03:00:00.000Z'))
    try {
      downNet(answer)
      const result = await importNet('jp')
      expect(result.status).toBe(503)
      expect(result.body).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503, data: { code: 'NET_MAINTENANCE' } })
      expect(result.body.message).toMatch(/^maimai NET.*メンテナンス中/)
      expect(result.text).not.toMatch(/internal server error/i)
      expect(result.body.data.retryAfter).toBeUndefined()
      expect(result.headers.get('retry-after')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("sends the end of Japan's daily window as retryAfter and Retry-After inside it", async () => {
    // 05:26 JST, when the owner tapped import (gekichumai/dxrating-ios#242); only Date is faked, so I/O still runs
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-29T20:26:00.000Z'))
    try {
      downNet(() => html(scheduledPage))
      const result = await importNet('jp')
      expect(result.status).toBe(503)
      expect(result.body.data).toEqual({
        code: 'NET_MAINTENANCE',
        retryAfter: '2026-11-29T22:00:00.000Z',
        retryAfterSeconds: 5640,
      })
      expect(result.headers.get('retry-after')).toBe('5640')
      expect(result.body.message).toBe(
        'maimai NETは日本時間7:00までメンテナンス中です。終了後にもう一度お試しください。',
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("speaks the request's language, English when it has none of ours", async () => {
    downNet(() => redirect('https://lng-tgk-aime-gw.am-all.net/common_auth/maintenance.html'))
    const english = await importNet('intl', { language: 'en-US,en;q=0.9' })
    expect(english.status).toBe(503)
    expect(english.body.message).toBe('maimai NET is under maintenance. Try again after it ends.')
    expect(english.body.data).toEqual({ code: 'NET_MAINTENANCE' })
    expect(english.headers.get('retry-after')).toBeNull()

    expect((await importNet('intl', { language: 'zh-Hans-CN' })).body.message).toContain('正在维护')
    expect((await importNet('intl', { language: 'de-DE' })).body.message).toContain('under maintenance')
  })

  it('answers 400 INVALID_CREDENTIALS when SEGA refuses the login, without echoing it', async () => {
    upstream.net = createFakeNet({ id: SEGA_ID, password: PASSWORD }).fetch
    for (const region of ['jp', 'intl'] as const) {
      const result = await importNet(region, { password: 'wrong-fixture-password' })
      expect(result.status).toBe(400)
      expect(result.body).toMatchObject({ code: 'BAD_REQUEST', data: { code: 'INVALID_CREDENTIALS' } })
      expect(result.text).not.toContain(SEGA_ID)
      expect(result.text).not.toContain('wrong-fixture-password')
    }
  })

  it('answers 502 NET_UNAVAILABLE when maimai NET cannot be read', async () => {
    upstream.net = async () => {
      throw new Error('upstream connection reset')
    }
    const result = await importNet('jp', { language: 'en' })
    expect(result.status).toBe(502)
    expect(result.body).toMatchObject({ code: 'BAD_GATEWAY', data: { code: 'NET_UNREACHABLE' } })
    expect(result.body.message).toContain('scores you already imported are safe')
    expect(result.text).not.toContain('upstream connection reset')
  })

  it('still imports when maimai NET is up', async () => {
    upstream.net = createFakeNet({ id: SEGA_ID, password: PASSWORD }).fetch
    const result = await importNet('jp')
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ recentRecords: [], musicRecords: [] })
  })

  it('documents the failures in the OpenAPI spec', async () => {
    const spec = (await (await fetch(`${getBaseUrl()}/spec.json`)).json()) as Record<string, any>
    const responses =
      spec.paths['/api/v1/io/import/maimai-net']?.post?.responses ??
      spec.paths['/io/import/maimai-net']?.post?.responses
    expect(Object.keys(responses)).toEqual(expect.arrayContaining(['400', '422', '502', '503']))
    expect(JSON.stringify(responses['503'])).toContain('NET_MAINTENANCE')
  })
})

// the scheduled page is matched by the same marker list the client uses
it('the synthetic page carries a real maintenance marker', () => {
  expect(URLS.CHECKLIST.MAINTENANCE.some((marker) => scheduledPage.includes(marker))).toBe(true)
})