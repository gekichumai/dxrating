import { describe, expect, it } from 'vite-plus/test'
import { scrubBreadcrumb, scrubEvent, scrubSpan, scrubUrl } from './sentryScrub'

const callback = 'https://dxrating.net/io/import/lxns/oauth_callback?code=synthetic-code&state=synthetic-state'

describe('Sentry scrubbing of OAuth callback parameters', () => {
  it('filters code and state from a worker request event (the shape @sentry/cloudflare emits)', () => {
    const event = scrubEvent({
      request: { url: callback, query_string: 'code=synthetic-code&state=synthetic-state' },
      transaction: 'GET /io/import/lxns/oauth_callback?code=synthetic-code&state=synthetic-state',
    })
    const serialized = JSON.stringify(event)
    expect(serialized).not.toContain('synthetic-code')
    expect(serialized).not.toContain('synthetic-state')
    expect(event.transaction).toBe('GET /io/import/lxns/oauth_callback?code=%5BFiltered%5D&state=%5BFiltered%5D')
    expect(event.request?.url).toBe(
      'https://dxrating.net/io/import/lxns/oauth_callback?code=%5BFiltered%5D&state=%5BFiltered%5D',
    )
  })

  it('filters object and tuple query strings and navigation breadcrumbs', () => {
    const event = scrubEvent({
      request: { query_string: { code: 'synthetic-code', state: 'synthetic-state', locale: 'ja' } },
      breadcrumbs: [{ data: { from: '/rating', to: '/io/import/lxns/oauth_callback?code=synthetic-code&state=s' } }],
    })
    expect(event.request?.query_string).toEqual({ code: '[Filtered]', state: '[Filtered]', locale: 'ja' })
    expect(JSON.stringify(event)).not.toContain('synthetic-code')
    expect(scrubEvent({ request: { query_string: [['code', 'synthetic-code']] as Array<[string, string]> } })).toEqual({
      request: { query_string: [['code', '[Filtered]']] },
    })
    expect(scrubBreadcrumb({ data: { url: `${callback}#x` } }).data?.url).not.toContain('synthetic')
  })

  it('filters trace attributes and spans (url.full, url.query, http.target)', () => {
    const event = scrubEvent({
      contexts: {
        trace: {
          data: {
            'url.full': callback,
            'url.query': '?code=synthetic-code&state=synthetic-state',
            'http.target': '/io/import/lxns/oauth_callback?code=synthetic-code',
            'http.method': 'GET',
          },
        },
      },
      spans: [{ description: `GET ${callback}`, data: { 'url.full': callback } }],
    })
    expect(JSON.stringify(event)).not.toMatch(/synthetic-(code|state)/)
    expect(event.contexts?.trace?.data?.['http.method']).toBe('GET')
    expect(scrubSpan({ description: `GET ${callback}` }).description).toMatch(/^GET https:\/\/dxrating\.net\/io/)
  })

  it('filters the token of a password reset landing from the request, transaction and pageload', () => {
    const landing = 'https://dxrating.net/ja/account/reset-password?token=synthetic-reset-token'
    const event = scrubEvent({
      request: { url: landing, query_string: 'token=synthetic-reset-token' },
      transaction: 'GET /ja/account/reset-password?token=synthetic-reset-token',
      contexts: { trace: { data: { 'url.full': landing, 'url.query': '?token=synthetic-reset-token' } } },
      breadcrumbs: [{ data: { from: '/rating', to: '/ja/account/reset-password?token=synthetic-reset-token' } }],
    })
    expect(JSON.stringify(event)).not.toContain('synthetic-reset-token')
    expect(event.request?.url).toBe('https://dxrating.net/ja/account/reset-password?token=%5BFiltered%5D')
  })

  it("filters the secret path segment of the backend's mailed reset link (SECRET_URL_PATHS)", () => {
    const link = 'https://miruku.dxrating.net/api/auth/reset-password/synthetic-path-token?callbackURL=x'
    const event = scrubEvent({
      breadcrumbs: [{ data: { url: link } }],
      spans: [{ description: `GET ${link}`, data: { 'url.full': link } }],
    })
    expect(JSON.stringify(event)).not.toContain('synthetic-path-token')
    expect(scrubSpan({ description: 'GET /api/auth/reset-password/synthetic-path-token' }).description).toBe(
      'GET /api/auth/reset-password/[Filtered]',
    )
  })

  it('leaves other URLs alone', () => {
    expect(scrubUrl('/songs/abc?type=dx')).toBe('/songs/abc?type=dx')
    expect(scrubUrl('https://dxrating.net/rating')).toBe('https://dxrating.net/rating')
  })

  it('scrubs dxr_pat_, dxr_oat_, dxr_ort_, and dxr_oc_ agent tokens from event messages, exceptions, urls, and breadcrumbs', () => {
    for (const prefix of ['dxr_pat_', 'dxr_oat_', 'dxr_ort_', 'dxr_oc_']) {
      const token = `${prefix}ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123456789_`
      const event = scrubEvent({
        message: `Bearer ${token} failed`,
        exception: { values: [{ type: 'Error', value: `Authorization: Bearer ${token}` }] },
        request: { url: `https://dxrating.net/api/v1/me/saves?token=${token}` },
        breadcrumbs: [{ message: `Used ${token}`, data: { url: `https://dxrating.net/${token}` } }],
      })
      const serialized = JSON.stringify(event)
      expect(serialized).not.toContain(token)
      expect(serialized).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWXYZ')
      expect(serialized).toContain('[Filtered]')
    }
  })
})