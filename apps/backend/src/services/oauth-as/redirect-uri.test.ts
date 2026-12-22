import { describe, expect, it } from 'vite-plus/test'
import { redirectOriginOf, redirectUriMatchesRegistered, validateClientUri, validateRedirectUri } from './redirect-uri'
import { resolveOAuthResource } from './resource'

describe('validateRedirectUri', () => {
  it('accepts loopback HTTP redirect URIs (localhost, 127.0.0.1, [::1])', () => {
    for (const uri of [
      'http://localhost/callback',
      'http://localhost:8080/oauth/cb',
      'http://127.0.0.1/cb',
      'http://127.0.0.1:49152/callback?x=1',
      'http://[::1]:5173/callback',
      'http://[::1]/cb',
    ]) {
      const res = validateRedirectUri(uri)
      expect(res, uri).toMatchObject({ ok: true, isLoopback: true })
    }
  })

  it('accepts public HTTPS redirect URIs', () => {
    for (const uri of ['https://claude.ai/api/mcp/auth_callback', 'https://app.example.com:8443/cb']) {
      const res = validateRedirectUri(uri)
      expect(res, uri).toMatchObject({ ok: true, isLoopback: false })
    }
  })

  it('rejects non-loopback HTTP, fragments, credentials, wildcards, and non-HTTP(S) schemes', () => {
    for (const bad of [
      '',
      '   ',
      'http://example.com/callback',
      'http://10.0.0.1/callback',
      'https://example.com/cb#frag',
      'https://user:pass@example.com/cb',
      'https://*.example.com/cb',
      'https://example.com/*/cb',
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      'dxrating://callback',
    ]) {
      expect(validateRedirectUri(bad).ok, bad).toBe(false)
    }
  })

  it('rejects private, loopback, link-local, metadata, and IPv4-mapped IPv6 addresses on HTTPS', () => {
    for (const bad of [
      'https://localhost/cb',
      'https://sub.localhost/cb',
      'https://mybox.local/cb',
      'https://service.internal/cb',
      'https://intranet/cb',
      'https://127.0.0.1/cb',
      'https://10.0.0.5/cb',
      'https://172.16.0.1/cb',
      'https://172.31.255.254/cb',
      'https://192.168.1.1/cb',
      'https://169.254.169.254/latest/meta-data',
      'https://100.64.0.1/cb',
      'https://0.0.0.0/cb',
      'https://[::1]/cb',
      'https://[fc00::1]/cb',
      'https://[fe80::1]/cb',
      'https://[::ffff:127.0.0.1]/cb',
      'https://[::ffff:169.254.169.254]/cb',
    ]) {
      expect(validateRedirectUri(bad).ok, bad).toBe(false)
    }
  })

  it('accepts public IPv4/IPv6 HTTPS literals', () => {
    expect(validateRedirectUri('https://93.184.216.34/cb').ok).toBe(true)
    expect(validateRedirectUri('https://[2606:2800:220:1:248:1893:25c8:1946]/cb').ok).toBe(true)
  })
})

describe('validateClientUri', () => {
  it('accepts public HTTPS or loopback HTTP client URIs and rejects unsafe ones', () => {
    expect(validateClientUri('https://claude.ai').ok).toBe(true)
    expect(validateClientUri('http://127.0.0.1:3000').ok).toBe(true)
    expect(validateClientUri('javascript:alert(1)').ok).toBe(false)
    expect(validateClientUri('https://169.254.169.254/').ok).toBe(false)
  })
})

describe('redirectUriMatchesRegistered', () => {
  it('matches exact URIs and allows RFC 8252 §7.3 dynamic loopback IP ports (127.0.0.1 and [::1]) on reconnect', () => {
    const regNoPort = ['http://127.0.0.1/callback']
    expect(redirectUriMatchesRegistered(regNoPort, 'http://127.0.0.1/callback')).toBe(true)
    expect(redirectUriMatchesRegistered(regNoPort, 'http://127.0.0.1:54321/callback')).toBe(true)
    expect(redirectUriMatchesRegistered(regNoPort, 'http://127.0.0.1:54321/other')).toBe(false)
    expect(redirectUriMatchesRegistered(regNoPort, 'http://localhost:54321/callback')).toBe(false)

    // RFC 8252 §7.3: native loopback IP redirects allow port variation even when an explicit port was registered,
    // keeping scheme, loopback IP host, path, and query fixed.
    const regWithIpPort = ['http://127.0.0.1:8787/callback?mode=mcp']
    expect(redirectUriMatchesRegistered(regWithIpPort, 'http://127.0.0.1:8787/callback?mode=mcp')).toBe(true)
    expect(redirectUriMatchesRegistered(regWithIpPort, 'http://127.0.0.1:9999/callback?mode=mcp')).toBe(true)
    expect(redirectUriMatchesRegistered(regWithIpPort, 'http://127.0.0.1:9999/callback')).toBe(false)
    expect(redirectUriMatchesRegistered(regWithIpPort, 'http://127.0.0.1:9999/other?mode=mcp')).toBe(false)

    const regIpv6WithPort = ['http://[::1]:5173/oauth/cb']
    expect(redirectUriMatchesRegistered(regIpv6WithPort, 'http://[::1]:61234/oauth/cb')).toBe(true)
    expect(redirectUriMatchesRegistered(regIpv6WithPort, 'http://[::1]:61234/wrong')).toBe(false)

    // localhost with an explicit port remains pinned to that port
    const regLocalhostWithPort = ['http://localhost:8787/callback']
    expect(redirectUriMatchesRegistered(regLocalhostWithPort, 'http://localhost:8787/callback')).toBe(true)
    expect(redirectUriMatchesRegistered(regLocalhostWithPort, 'http://localhost:9999/callback')).toBe(false)

    const regHttps = ['https://client.example.com/callback']
    expect(redirectUriMatchesRegistered(regHttps, 'https://client.example.com/callback')).toBe(true)
    expect(redirectUriMatchesRegistered(regHttps, 'https://client.example.com:8443/callback')).toBe(false)
  })

  it('extracts redirect origin cleanly', () => {
    expect(redirectOriginOf('https://claude.ai/api/mcp/auth_callback')).toBe('https://claude.ai')
    expect(redirectOriginOf('http://127.0.0.1:54321/cb')).toBe('http://127.0.0.1:54321')
  })
})

describe('resolveOAuthResource', () => {
  it('accepts supported canonical and request-origin /my/mcp and /api/v1/me resources', () => {
    expect(resolveOAuthResource('https://mcp.dxrating.net/my/mcp')).toEqual({
      ok: true,
      normalizedUrl: 'https://mcp.dxrating.net/my/mcp',
      audience: 'mcp',
    })
    expect(resolveOAuthResource('https://miruku.dxrating.net/api/v1/me/')).toEqual({
      ok: true,
      normalizedUrl: 'https://miruku.dxrating.net/api/v1/me',
      audience: 'me',
    })
    expect(resolveOAuthResource('http://127.0.0.1:41234/my/mcp', ['http://127.0.0.1:41234'])).toEqual({
      ok: true,
      normalizedUrl: 'http://127.0.0.1:41234/my/mcp',
      audience: 'mcp',
    })
  })

  it('rejects external origins, unsupported paths, query params, and fragments', () => {
    for (const bad of [
      '',
      'https://evil.example.com/my/mcp',
      'https://169.254.169.254/my/mcp',
      'https://mcp.dxrating.net/other',
      'https://miruku.dxrating.net/api/v1/saves',
      'https://mcp.dxrating.net/my/mcp?x=1',
      'https://mcp.dxrating.net/my/mcp#frag',
    ]) {
      expect(resolveOAuthResource(bad, ['http://127.0.0.1:41234']).ok, bad).toBe(false)
    }
  })
})