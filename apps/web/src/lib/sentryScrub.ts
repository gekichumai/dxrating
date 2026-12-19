import {
  FILTERED as REDACTED,
  SECRET_QUERY_KEYS,
  scrubAgentTokens,
  scrubSecretPathSegments,
} from '@gekichumai/api-contract'

/**
 * Some pages are opened with a credential in the query: OAuth callbacks (`/io/import/lxns/oauth_callback?code=…&state=…`)
 * and the mailed password reset link (`/account/reset-password?token=…`, a token that resets the account until it is
 * used). The pages remove them from the address bar after mounting, but Sentry captures the request (worker) and the
 * page URL (browser) before that, so every event, transaction and breadcrumb drops these parameters' values first,
 * and the secret path segments of the backend's links (`SECRET_URL_PATHS`) too. The lists are api-contract's, which
 * the backend's scrubber and request log read as well.
 */
const SECRET_QUERY_PARAMS: readonly string[] = SECRET_QUERY_KEYS

export function scrubUrl(input: string): string {
  const url = scrubAgentTokens(scrubSecretPathSegments(input))
  if (!SECRET_QUERY_PARAMS.some((name) => url.includes(`${name}=`))) return url
  try {
    const isAbsolute = /^[a-z][a-z\d+.-]*:\/\//i.test(url)
    const parsed = new URL(url, 'https://dxrating.net')
    let changed = false
    for (const name of SECRET_QUERY_PARAMS) {
      if (parsed.searchParams.has(name)) {
        parsed.searchParams.set(name, REDACTED)
        changed = true
      }
    }
    if (!changed) return url
    return isAbsolute ? parsed.toString() : `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return url
  }
}

const isSecret = (key: string) => SECRET_QUERY_PARAMS.includes(key)

type QueryString = string | Record<string, string> | Array<[string, string]>

function scrubQueryString(query: QueryString): QueryString {
  if (typeof query === 'string') return scrubUrl(`/?${query.replace(/^\?/, '')}`).replace(/^\/\?/, '')
  if (Array.isArray(query)) {
    return query.map(([key, value]): [string, string] => [key, isSecret(key) ? REDACTED : scrubAgentTokens(value)])
  }
  return Object.fromEntries(
    Object.entries(query).map(([key, value]) => [key, isSecret(key) ? REDACTED : scrubAgentTokens(value)]),
  )
}

type ScrubbableBreadcrumb = { message?: string; data?: Record<string, unknown> }

export function scrubBreadcrumb<B extends ScrubbableBreadcrumb>(breadcrumb: B): B {
  const next = {
    ...breadcrumb,
    ...(typeof breadcrumb.message === 'string' ? { message: scrubAgentTokens(breadcrumb.message) } : {}),
  }
  if (!next.data) return next
  const data = { ...next.data }
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== 'string') continue
    data[key] = key === 'url' || key === 'from' || key === 'to' ? scrubUrl(value) : scrubAgentTokens(value)
  }
  return { ...next, data }
}

/** Span and trace attributes (`url.full`, `url.query`, `http.target`, `http.query`, …) carry the request URL too */
function scrubData(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => {
      if (typeof value !== 'string') return [key, value]
      if (/query$/i.test(key)) return [key, scrubQueryString(value)]
      return [key, scrubText(value)]
    }),
  )
}

/** Transaction names and span descriptions look like `GET /path?query`: scrub only the URL part */
const scrubText = (text: string) => {
  const scrubbed = scrubAgentTokens(scrubSecretPathSegments(text))
  return scrubbed.includes('?') ? scrubbed.replace(/\S*\?\S*/g, scrubUrl) : scrubbed
}

type ScrubbableSpan = { description?: string; data?: Record<string, unknown> }

/** For `beforeSendSpan` */
export function scrubSpan<S extends ScrubbableSpan>(span: S): S {
  return {
    ...span,
    ...(span.description ? { description: scrubText(span.description) } : {}),
    ...(span.data ? { data: scrubData(span.data) } : {}),
  }
}

type ScrubbableEvent = {
  message?: string
  exception?: { values?: Array<{ type?: string; value?: string }> }
  request?: { url?: string; query_string?: QueryString; headers?: Record<string, string> }
  breadcrumbs?: ScrubbableBreadcrumb[]
  transaction?: string
  tags?: Record<string, unknown>
  contexts?: { trace?: { data?: Record<string, unknown> } & Record<string, unknown> } & Record<string, unknown>
  spans?: ScrubbableSpan[]
}

/** For `beforeSend` and `beforeSendTransaction` */
export function scrubEvent<E extends ScrubbableEvent>(event: E): E {
  const scrubbed = { ...event }
  if (typeof scrubbed.message === 'string') scrubbed.message = scrubAgentTokens(scrubbed.message)
  if (scrubbed.exception?.values) {
    scrubbed.exception = {
      ...scrubbed.exception,
      values: scrubbed.exception.values.map((entry) => ({
        ...entry,
        ...(typeof entry.value === 'string' ? { value: scrubAgentTokens(entry.value) } : {}),
      })),
    }
  }
  if (scrubbed.request) {
    scrubbed.request = {
      ...scrubbed.request,
      ...(scrubbed.request.url ? { url: scrubUrl(scrubbed.request.url) } : {}),
      ...(scrubbed.request.query_string ? { query_string: scrubQueryString(scrubbed.request.query_string) } : {}),
    }
  }
  if (scrubbed.breadcrumbs) scrubbed.breadcrumbs = scrubbed.breadcrumbs.map(scrubBreadcrumb)
  if (scrubbed.transaction) scrubbed.transaction = scrubText(scrubbed.transaction)
  if (scrubbed.tags) scrubbed.tags = scrubData(scrubbed.tags)
  if (scrubbed.contexts?.trace?.data) {
    scrubbed.contexts = {
      ...scrubbed.contexts,
      trace: { ...scrubbed.contexts.trace, data: scrubData(scrubbed.contexts.trace.data) },
    }
  }
  if (scrubbed.spans) scrubbed.spans = scrubbed.spans.map(scrubSpan)
  return scrubbed
}

/** Spread into every `Sentry.init` (worker and browser) */
export const sentryScrubOptions = {
  beforeSend: scrubEvent,
  beforeSendTransaction: scrubEvent,
  beforeSendSpan: scrubSpan,
  beforeBreadcrumb: scrubBreadcrumb,
}