import { describe, expect, it } from 'vite-plus/test'
import {
  SECURITY_REPORT_ENDPOINT_GROUP,
  SENTRY_SECURITY_REPORT_ENDPOINT,
  type SecurityHeaderOptions,
  applySecurityHeaders as applyHeaders,
  buildContentSecurityPolicy,
  buildSecurityHeaders as buildHeaders,
  createCspNonce,
} from '../security-headers'

// A production build that calls the production backend
const production = { reportOnly: false, backendUrl: 'https://miruku.dxrating.net' } satisfies SecurityHeaderOptions
const buildSecurityHeaders = (options: SecurityHeaderOptions = {}) => buildHeaders({ ...production, ...options })
const applySecurityHeaders = (headers: Headers, options: SecurityHeaderOptions = {}) =>
  applyHeaders(headers, { ...production, ...options })

const getDirectiveSources = (policy: string, directive: string) => {
  const entry = policy.split('; ').find((item) => item.startsWith(`${directive} `))
  return entry?.split(' ').slice(1) ?? []
}

describe('security headers', () => {
  it('enforces the Content-Security-Policy with Sentry reporting', () => {
    expect(SENTRY_SECURITY_REPORT_ENDPOINT).toBe(
      'https://o4506648698683392.ingest.us.sentry.io/api/4511398317064192/security/?sentry_key=9346c04036724f129e00a750c8ab9415',
    )

    const headers = buildSecurityHeaders()
    const policy = headers['Content-Security-Policy']
    const scriptSources = getDirectiveSources(policy, 'script-src')
    const styleSources = getDirectiveSources(policy, 'style-src')
    const fontSources = getDirectiveSources(policy, 'font-src')
    const imageSources = getDirectiveSources(policy, 'img-src')
    const connectSources = getDirectiveSources(policy, 'connect-src')

    expect(headers).not.toHaveProperty('Content-Security-Policy-Report-Only')
    expect(headers['X-Frame-Options']).toBe('DENY')
    expect(headers['X-Content-Type-Options']).toBe('nosniff')
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin')
    expect(headers['Permissions-Policy']).toBe('geolocation=(), camera=(), microphone=()')
    expect(policy).toContain("default-src 'self'")
    expect(policy).toContain("object-src 'none'")
    expect(policy).not.toContain('*.')
    expect(scriptSources).toContain('https://razu.dxrating.net')
    expect(scriptSources).toContain('https://challenges.cloudflare.com')
    expect(scriptSources).toContain("'wasm-unsafe-eval'")
    expect(styleSources).toContain('https://fonts.googleapis.com')
    expect(fontSources).toContain('https://fonts.gstatic.com')
    expect(imageSources).toContain('https://miruku.dxrating.net/api/v1/chart-puzzle/image/')
    expect(imageSources).toContain('https://gravatar.com')
    expect(imageSources).toContain('https://avatars.githubusercontent.com')
    expect(imageSources).toContain('https://lh3.googleusercontent.com')
    expect(connectSources).toContain('https://shama.dxrating.net')
    expect(connectSources).toContain('https://www.diving-fish.com')
    expect(connectSources).toContain('https://fonts.googleapis.com')
    expect(connectSources).toContain('https://fonts.gstatic.com')
    expect(policy).toContain(`report-uri ${SENTRY_SECURITY_REPORT_ENDPOINT}`)
    expect(policy).toContain(`report-to ${SECURITY_REPORT_ENDPOINT_GROUP}`)
    expect(headers['Reporting-Endpoints']).toBe(
      `${SECURITY_REPORT_ENDPOINT_GROUP}="${SENTRY_SECURITY_REPORT_ENDPOINT}"`,
    )
    expect(JSON.parse(headers['Report-To'])).toEqual({
      group: SECURITY_REPORT_ENDPOINT_GROUP,
      max_age: 10886400,
      endpoints: [{ url: SENTRY_SECURITY_REPORT_ENDPOINT }],
      include_subdomains: true,
    })
  })

  it('allows images from any https host, for chart comments, and a bare https: in no other directive', () => {
    const policy = buildSecurityHeaders()['Content-Security-Policy']
    const directives = policy.split('; ').map((entry) => entry.split(' '))
    const withBareHttps = directives.filter(([, ...sources]) => sources.includes('https:')).map(([name]) => name)

    expect(withBareHttps).toEqual(['img-src'])
    expect(getDirectiveSources(policy, 'img-src')).not.toContain('http:')
    expect(getDirectiveSources(policy, 'img-src')).not.toContain('*')
  })

  it('forbids framing, consistently with X-Frame-Options: DENY', () => {
    const headers = buildSecurityHeaders()

    expect(headers['X-Frame-Options']).toBe('DENY')
    expect(getDirectiveSources(headers['Content-Security-Policy'], 'frame-ancestors')).toEqual(["'none'"])
  })

  it('does not allow eval', () => {
    const policy = buildContentSecurityPolicy({ nonce: createCspNonce() })

    expect(policy).not.toContain("'unsafe-eval'")
    // sql.js loads its WebAssembly binary from the app itself.
    expect(policy).not.toContain('https://sql.js.org')
    // The browser SDK of Sentry reports through the backend tunnel.
    expect(getDirectiveSources(policy, 'connect-src')).not.toContain('https://o4506648698683392.ingest.us.sentry.io')
  })

  it('allows the inline scripts that carry the nonce of the response', () => {
    const nonce = createCspNonce()
    const scriptSources = getDirectiveSources(buildContentSecurityPolicy({ nonce }), 'script-src')

    expect(scriptSources).toContain(`'nonce-${nonce}'`)
    // Kept as a fallback for browsers without nonce support; browsers with it ignore 'unsafe-inline'.
    expect(scriptSources).toContain("'unsafe-inline'")
    expect(getDirectiveSources(buildContentSecurityPolicy(), 'script-src').some((s) => s.startsWith("'nonce-"))).toBe(
      false,
    )
  })

  it('never puts the nonce in style-src, where it would disable the inline styles of Emotion', () => {
    const nonce = createCspNonce()
    const styleSources = getDirectiveSources(buildContentSecurityPolicy({ nonce }), 'style-src')

    expect(styleSources).not.toContain(`'nonce-${nonce}'`)
    expect(styleSources).toContain("'unsafe-inline'")
  })

  it('creates a fresh 128-bit base64 nonce each time', () => {
    const nonces = new Set(Array.from({ length: 32 }, () => createCspNonce()))

    expect(nonces.size).toBe(32)
    for (const nonce of nonces) {
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/)
    }
  })

  it('trials strict-dynamic in a Report-Only policy beside the enforced one', () => {
    const nonce = createCspNonce()
    const headers = buildSecurityHeaders({ nonce })
    const enforcedScripts = getDirectiveSources(headers['Content-Security-Policy'], 'script-src')
    const trial = headers['Content-Security-Policy-Report-Only']

    expect(enforcedScripts).not.toContain("'strict-dynamic'")
    expect(getDirectiveSources(trial, 'script-src')).toEqual(
      expect.arrayContaining([`'nonce-${nonce}'`, "'strict-dynamic'"]),
    )
    expect(trial).not.toContain("'unsafe-eval'")
    expect(getDirectiveSources(trial, 'frame-ancestors')).toEqual(["'none'"])
    expect(trial).toContain(`report-uri ${SENTRY_SECURITY_REPORT_ENDPOINT}`)
    // Without a nonce, strict-dynamic would block every script.
    expect(buildSecurityHeaders()).not.toHaveProperty('Content-Security-Policy-Report-Only')
  })

  it('lets the enforced policy load the same-origin speculation rules of Cloudflare Speed Brain', () => {
    // Chromium 121-130 check the `Speculation-Rules: "/cdn-cgi/speculation"` fetch against script-src; 'self'
    // allows it as long as the enforced policy has no 'strict-dynamic', which would make the browser ignore 'self'.
    const nonce = createCspNonce()
    const enforcedScripts = getDirectiveSources(
      buildSecurityHeaders({ nonce })['Content-Security-Policy'],
      'script-src',
    )

    expect(enforcedScripts).toContain("'self'")
    expect(enforcedScripts).not.toContain("'strict-dynamic'")
    // Allowed without widening the policy: no wildcard and no extra origin for /cdn-cgi/.
    expect(enforcedScripts.some((source) => source.includes('*') || source.includes('/cdn-cgi'))).toBe(false)
  })

  it('applies the headers to a response without replacing unrelated headers', () => {
    const nonce = createCspNonce()
    const responseHeaders = new Headers({ 'Cache-Control': 'public, max-age=60' })

    applySecurityHeaders(responseHeaders, { nonce })

    expect(responseHeaders.get('Cache-Control')).toBe('public, max-age=60')
    expect(responseHeaders.get('Content-Security-Policy')).toContain(`'nonce-${nonce}'`)
    expect(responseHeaders.get('Content-Security-Policy')).toContain(`report-uri ${SENTRY_SECURITY_REPORT_ENDPOINT}`)
    expect(responseHeaders.get('Content-Security-Policy-Report-Only')).toContain("'strict-dynamic'")
  })

  it('allows the backend the build is configured with', () => {
    const local = getDirectiveSources(
      buildContentSecurityPolicy({ backendUrl: 'http://localhost:3000' }),
      'connect-src',
    )
    const prod = getDirectiveSources(
      buildContentSecurityPolicy({ backendUrl: 'https://miruku.dxrating.net/' }),
      'connect-src',
    )

    expect(local).toContain('http://localhost:3000')
    expect(prod.filter((source) => source === 'https://miruku.dxrating.net')).toHaveLength(1)
    expect(getDirectiveSources(buildContentSecurityPolicy({ backendUrl: 'not a url' }), 'connect-src')).toEqual(
      getDirectiveSources(buildContentSecurityPolicy(), 'connect-src'),
    )

    const localImages = getDirectiveSources(
      buildContentSecurityPolicy({ backendUrl: 'http://localhost:3000' }),
      'img-src',
    )
    const prodImages = getDirectiveSources(
      buildContentSecurityPolicy({ backendUrl: 'https://miruku.dxrating.net/' }),
      'img-src',
    )
    expect(localImages).toContain('http://localhost:3000/api/v1/chart-puzzle/image/')
    expect(
      prodImages.filter((source) => source === 'https://miruku.dxrating.net/api/v1/chart-puzzle/image/'),
    ).toHaveLength(1)
  })

  it('only reports on the development server, whose own scripts carry no nonce', () => {
    const headers = buildSecurityHeaders({ nonce: createCspNonce(), reportOnly: true })

    expect(headers).not.toHaveProperty('Content-Security-Policy')
    expect(headers['Content-Security-Policy-Report-Only']).not.toContain("'strict-dynamic'")
    expect(headers['X-Frame-Options']).toBe('DENY')
  })
})