import { MY_MCP_PATH } from '@gekichumai/api-contract'

export type AgentResourceAudience = 'mcp' | 'me'

export const API_ME_RESOURCE_PATH = '/api/v1/me'
export const CANONICAL_MCP_RESOURCE = `https://mcp.dxrating.net${MY_MCP_PATH}`
export const CANONICAL_ME_RESOURCE = `https://miruku.dxrating.net${API_ME_RESOURCE_PATH}`

const TRUSTED_RESOURCE_ORIGINS: ReadonlySet<string> = new Set([
  'https://mcp.dxrating.net',
  'https://miruku.dxrating.net',
])

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export type OAuthResourceResolution =
  | { readonly ok: true; readonly normalizedUrl: string; readonly audience: AgentResourceAudience }
  | { readonly ok: false; readonly reason: string }

function normalizeResourcePath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1)
  }
  return pathname
}

export function classifyOAuthResourcePath(pathname: string): AgentResourceAudience | null {
  const normalized = normalizeResourcePath(pathname)
  if (normalized === MY_MCP_PATH) return 'mcp'
  if (normalized === API_ME_RESOURCE_PATH) return 'me'
  return null
}

export function classifyOAuthResource(rawResource: string): AgentResourceAudience | null {
  try {
    const url = new URL(rawResource)
    return classifyOAuthResourcePath(url.pathname)
  } catch {
    return null
  }
}

export function trustedResourceOriginsFrom(extraOrigins: readonly (string | undefined)[]): Set<string> {
  const allowed = new Set(TRUSTED_RESOURCE_ORIGINS)
  for (const candidate of extraOrigins) {
    if (!candidate) continue
    try {
      const url = new URL(candidate)
      if (url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname.toLowerCase()))) {
        allowed.add(url.origin)
      }
    } catch {
      // Ignore malformed configured/request origin strings
    }
  }
  return allowed
}

export function requestOriginFromHeaders(headers: Headers | undefined, fallbackUrl?: string): string | undefined {
  if (!headers) return fallbackUrl
  const first = (v: string | null) => v?.split(',')[0]?.trim() || undefined
  const protoRaw = first(headers.get('x-forwarded-proto'))?.toLowerCase()
  const proto = protoRaw === 'http' || protoRaw === 'https' ? protoRaw : undefined
  const hostCandidate = first(headers.get('x-forwarded-host')) ?? first(headers.get('host'))
  if (hostCandidate && !/[\s/@\\]/.test(hostCandidate)) {
    try {
      const check = new URL(`https://${hostCandidate}`)
      if (check.hostname.length > 0 && check.pathname === '/' && !check.search && !check.hash) {
        const resolvedProto = proto ?? (LOOPBACK_HOSTS.has(check.hostname.toLowerCase()) ? 'http' : 'https')
        return `${resolvedProto}://${hostCandidate}`
      }
    } catch {
      // Fall back below
    }
  }
  return fallbackUrl
}

/**
 * Validates an RFC 8707 `resource` indicator URL against supported DXRating resource endpoints
 * (`/my/mcp` and `/api/v1/me`) on trusted origins (canonical production hosts plus the active request origin).
 */
export function resolveOAuthResource(
  rawResource: string,
  extraOrigins: readonly (string | undefined)[] = [],
): OAuthResourceResolution {
  if (!rawResource || rawResource.length > 2048 || /\s/.test(rawResource) || rawResource.includes('#')) {
    return { ok: false, reason: 'Invalid resource indicator URL.' }
  }
  let url: URL
  try {
    url = new URL(rawResource)
  } catch {
    return { ok: false, reason: 'Invalid resource indicator URL.' }
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return { ok: false, reason: 'Resource indicator URL must not contain query parameters, fragments, or credentials.' }
  }
  const allowedOrigins = trustedResourceOriginsFrom(extraOrigins)
  if (!allowedOrigins.has(url.origin)) {
    return { ok: false, reason: `Unsupported resource origin '${url.origin}'.` }
  }
  const audience = classifyOAuthResourcePath(url.pathname)
  if (!audience) {
    return { ok: false, reason: `Unsupported resource path '${url.pathname}'.` }
  }
  return {
    ok: true,
    normalizedUrl: `${url.origin}${normalizeResourcePath(url.pathname)}`,
    audience,
  }
}