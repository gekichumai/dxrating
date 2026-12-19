import { isIP } from 'node:net'

export type RedirectUriValidation =
  | { readonly ok: true; readonly url: URL; readonly origin: string; readonly isLoopback: boolean }
  | { readonly ok: false; readonly reason: string }

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const LOOPBACK_IP_HOSTS = new Set(['127.0.0.1', '[::1]'])

function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase())
}

function isLoopbackIpHost(hostname: string): boolean {
  return LOOPBACK_IP_HOSTS.has(hostname.toLowerCase())
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  const octets = parts.map((part) => Number(part))
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null
  return octets as [number, number, number, number]
}

function isDisallowedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip)
  if (!octets) return true
  const [a, b, c] = octets
  if (a === 0) return true // 0.0.0.0/8 ("this" network)
  if (a === 10) return true // 10.0.0.0/8 (private)
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 (private)
  if (a === 192 && b === 0 && c === 0) return true // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 2) return true // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true // 192.168.0.0/16 (private)
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15 (benchmark)
  if (a === 198 && b === 51 && c === 100) return true // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
  return false
}

function expandIpv6(ip: string): number[] | null {
  const lower = ip.toLowerCase()
  const zoneIndex = lower.indexOf('%')
  const clean = zoneIndex === -1 ? lower : lower.slice(0, zoneIndex)
  const halves = clean.split('::')
  if (halves.length > 2) return null

  const parseGroups = (part: string): number[] | null => {
    if (!part) return []
    const tokens = part.split(':')
    const groups: number[] = []
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!
      if (token.includes('.')) {
        // Embedded IPv4 in the last group
        if (i !== tokens.length - 1) return null
        const octets = parseIpv4Octets(token)
        if (!octets) return null
        groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3])
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null
        groups.push(Number.parseInt(token, 16))
      }
    }
    return groups
  }

  if (halves.length === 1) {
    const groups = parseGroups(halves[0]!)
    return groups && groups.length === 8 ? groups : null
  }
  const left = parseGroups(halves[0]!)
  const right = parseGroups(halves[1]!)
  if (!left || !right) return null
  const missing = 8 - (left.length + right.length)
  if (missing < 1) return null
  return [...left, ...new Array<number>(missing).fill(0), ...right]
}

function isDisallowedIpv6(ip: string): boolean {
  const groups = expandIpv6(ip)
  if (!groups) return true
  const isUnspecified = groups.every((g) => g === 0)
  const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1
  if (isUnspecified || isLoopback) return true
  const first = groups[0]!
  // fc00::/7 ULA, fe80::/10 link-local, ff00::/8 multicast
  if ((first & 0xfe00) === 0xfc00) return true
  if ((first & 0xffc0) === 0xfe80) return true
  if ((first & 0xff00) === 0xff00) return true
  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    const g6 = groups[6]!
    const g7 = groups[7]!
    const mapped = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`
    return isDisallowedIpv4(mapped)
  }
  return false
}

function isDisallowedIpLiteral(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, '')
  const family = isIP(bare)
  if (family === 4) return isDisallowedIpv4(bare)
  if (family === 6) return isDisallowedIpv6(bare)
  return false
}

/**
 * Validates an OAuth 2.1 / RFC 8252 redirect URI:
 * - Loopback HTTP (`http://localhost[:port]/...`, `http://127.0.0.1[:port]/...`, `http://[::1][:port]/...`)
 * - Public HTTPS (`https://...` with public hostname, rejecting fragments, credentials, wildcards,
 *   and private/link-local/metadata IP literals)
 */
export function validateRedirectUri(rawUri: string): RedirectUriValidation {
  if (!rawUri || rawUri.length > 2048 || /\s/.test(rawUri)) {
    return { ok: false, reason: 'Redirect URI must be a non-empty URL without whitespace.' }
  }
  if (rawUri.includes('#')) {
    return { ok: false, reason: 'Redirect URI must not contain a fragment (#).' }
  }
  if (rawUri.includes('*')) {
    return { ok: false, reason: 'Redirect URI must not contain wildcards (*).' }
  }

  let url: URL
  try {
    url = new URL(rawUri)
  } catch {
    return { ok: false, reason: 'Redirect URI is not a valid URL.' }
  }

  if (url.hash !== '') {
    return { ok: false, reason: 'Redirect URI must not contain a fragment (#).' }
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, reason: 'Redirect URI must not contain embedded credentials.' }
  }
  if (!url.hostname) {
    return { ok: false, reason: 'Redirect URI must include a hostname.' }
  }

  const hostnameLower = url.hostname.toLowerCase()

  if (url.protocol === 'http:') {
    if (!isLoopbackHost(hostnameLower)) {
      return { ok: false, reason: 'Non-loopback redirect URIs must use HTTPS.' }
    }
    return { ok: true, url, origin: url.origin, isLoopback: true }
  }

  if (url.protocol === 'https:') {
    if (
      hostnameLower === 'localhost' ||
      hostnameLower.endsWith('.localhost') ||
      hostnameLower.endsWith('.local') ||
      hostnameLower.endsWith('.internal')
    ) {
      return { ok: false, reason: 'HTTPS redirect URI must use a public hostname.' }
    }
    if (isDisallowedIpLiteral(hostnameLower)) {
      return { ok: false, reason: 'Redirect URI must not target a private, loopback, or link-local IP address.' }
    }
    const bare = hostnameLower.replace(/^\[|\]$/g, '')
    if (isIP(bare) === 0 && !hostnameLower.includes('.')) {
      return { ok: false, reason: 'HTTPS redirect URI must use a fully qualified public domain name.' }
    }
    return { ok: true, url, origin: url.origin, isLoopback: false }
  }

  return { ok: false, reason: `Unsupported redirect URI scheme '${url.protocol}'.` }
}

/**
 * Validates an optional `client_uri` metadata URL (public HTTPS or loopback HTTP, no fragments or credentials).
 */
export function validateClientUri(rawUri: string): { ok: true; url: URL } | { ok: false; reason: string } {
  const checked = validateRedirectUri(rawUri)
  if (!checked.ok) {
    return { ok: false, reason: checked.reason.replace('Redirect URI', 'client_uri') }
  }
  return { ok: true, url: checked.url }
}

function hasExplicitPort(rawUri: string): boolean {
  const schemeEnd = rawUri.indexOf('://')
  if (schemeEnd === -1) return false
  const afterScheme = rawUri.slice(schemeEnd + 3)
  const pathStart = afterScheme.search(/[/?#]/)
  const authority = pathStart === -1 ? afterScheme : afterScheme.slice(0, pathStart)
  // IPv6 literal `[::1]:8080` vs `[::1]`
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']')
    return close !== -1 && authority.slice(close + 1).startsWith(':')
  }
  return authority.includes(':')
}

/**
 * Matches a candidate redirect URI against a client's registered `redirect_uris`.
 * Exact match is always accepted. Per RFC 8252 §7.3, native loopback IP redirects (`127.0.0.1` and `[::1]`)
 * allow the ephemeral port to vary across authorization requests even when a port was registered, while keeping
 * scheme, loopback IP host, path, and query exact. `localhost` allows dynamic ports only when registered without a port.
 */
export function redirectUriMatchesRegistered(registeredUris: readonly string[], candidateUri: string): boolean {
  if (registeredUris.includes(candidateUri)) return true

  const candidateCheck = validateRedirectUri(candidateUri)
  if (!candidateCheck.ok || !candidateCheck.isLoopback) return false
  const candidateUrl = candidateCheck.url
  const candidateIsIp = isLoopbackIpHost(candidateUrl.hostname)

  for (const registered of registeredUris) {
    if (!candidateIsIp && hasExplicitPort(registered)) continue
    const registeredCheck = validateRedirectUri(registered)
    if (!registeredCheck.ok || !registeredCheck.isLoopback) continue
    const regUrl = registeredCheck.url
    if (
      regUrl.protocol === candidateUrl.protocol &&
      regUrl.hostname.toLowerCase() === candidateUrl.hostname.toLowerCase() &&
      regUrl.pathname === candidateUrl.pathname &&
      regUrl.search === candidateUrl.search
    ) {
      return true
    }
  }
  return false
}

export function redirectOriginOf(redirectUri: string): string {
  return new URL(redirectUri).origin
}