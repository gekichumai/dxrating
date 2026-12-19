import type { MiddlewareHandler } from 'hono'
import { ProcedureContract } from '@orpc/contract'
import { getOpenAPIMeta } from '@orpc/openapi'
import { z } from 'zod'
import {
  CLOUD_SAVE_NET_IMPORT_ROUTE,
  FILTERED,
  getCredentials,
  SECRET_QUERY_KEYS,
  scrubAgentTokens,
  scrubSecretPathSegments,
  type CredentialKind,
} from '@gekichumai/api-contract'
import { appContract } from '../contract'

/**
 * Credential hygiene (design §7.2). SEGA IDs and passwords are used for one request and must never reach a log line
 * (evlog), Sentry (events, breadcrumbs, logs), PostHog, an error message or the database; nor may LXNS tokens,
 * cookies or Authorization headers reach telemetry.
 *
 * Two layers:
 * - By key, everywhere: values under a credential key (`password`, `access_token`, `cookie`, ...) are replaced, and
 *   on the maimai NET routes also `id`, `segaId` and `sid` (the SEGA ID fields of their bodies and login forms).
 * - By value: while a NET request runs (and for a grace period after it, as Sentry processes events
 *   asynchronously), the SEGA ID and password it carries are held in an in-memory registry, and every string sent to
 *   telemetry has them replaced, wherever they appear (an upstream error message, an exception, a breadcrumb).
 *   The registry is memory only and never persisted.
 */

export { FILTERED }

/** Keys whose values are credentials on every route (compared lower-cased, without `-` and `_`) */
const CREDENTIAL_KEYS = new Set([
  'password',
  'passwd',
  'segaid',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'clientsecret',
  'codeverifier',
  'xapikey',
  'authorization',
  'proxyauthorization',
  'cookie',
  'cookies',
  'setcookie',
])

/** Keys that hold the SEGA ID on the maimai NET routes (`id` in their bodies, `sid` in the intl login form) */
const NET_ROUTE_CREDENTIAL_KEYS = new Set(['id', 'sid'])

/** Query parameters whose values are secrets, from the list every sink shares */
const CREDENTIAL_QUERY_PARAMETERS: ReadonlySet<string> = new Set(SECRET_QUERY_KEYS)

/**
 * A credential query parameter inside any string: a URL (`url.full`, `http.target`, a span description, an error
 * message quoting a URL) or a bare query, with or without its `?` (`http.query`, `url.query`). The value runs to the
 * next `&`, `#`, quote, angle bracket or whitespace.
 */
const CREDENTIAL_QUERY_PATTERN = new RegExp(
  `(^|[?&])(${[...CREDENTIAL_QUERY_PARAMETERS].map((name) => name.replace(/_/g, '(?:_|%5F)')).join('|')})=[^&#\\s"'<>]*`,
  'gi',
)

/**
 * The parameters drizzle puts in a failed query's message (`Failed query: …\nparams: a@b.c,…`), up to the stack. A
 * `DatabaseError` never carries that message, but Better Auth queries through its own drizzle instance and its errors
 * can reach telemetry whole.
 */
const QUERY_PARAMETERS_PATTERN = /(Failed query: [\s\S]*?\nparams: )[\s\S]*?(?=\n\s+at |$)/g

const normalizeKey = (key: string) => key.toLowerCase().replace(/[-_]/g, '')

/** The path of a URL, a path with a query, or a transaction name like `POST /functions/...` */
export function pathOf(urlOrPath: string | undefined): string {
  if (!urlOrPath) return ''
  const value = urlOrPath.replace(/^[A-Z]+ /, '')
  try {
    return new URL(value, 'http://localhost').pathname
  } catch {
    return value.split('?')[0] ?? ''
  }
}

// --- Credential routes ---

export interface CredentialRoute {
  /** `/api/v1/saves/{id}/imports/lxns`, `/api/auth/*` */
  readonly template: string
  readonly kind: CredentialKind
}

/**
 * Routes whose requests carry credentials beyond what the contract derivation finds; `/*` also matches every path
 * below. Every direct Hono route that takes a body is either here or in the test's list of routes without
 * credentials (`src/test/credential-routes.test.ts`).
 */
export const DIRECT_CREDENTIAL_ROUTES: ReadonlyArray<CredentialRoute> = [
  { template: '/functions/fetch-net-records/*', kind: 'sega' },
  { template: CLOUD_SAVE_NET_IMPORT_ROUTE.path, kind: 'sega' },
  // every LXNS, maishift, Diving-Fish, and Kamaitachi route: the direct OAuth callback, and routes added without a `credentials` mark
  { template: '/api/v1/io/import/lxns/*', kind: 'secret' },
  { template: '/api/v1/io/import/maishift/*', kind: 'secret' },
  { template: '/api/v1/io/import/diving-fish/*', kind: 'secret' },
  { template: '/api/v1/io/import/kamaitachi/*', kind: 'secret' },
  { template: '/api/auth/*', kind: 'secret' },
  { template: '/oauth/*', kind: 'secret' },
]

const isCredentialInputKey = (key: string) => {
  const normalized = normalizeKey(key)
  return (
    CREDENTIAL_KEYS.has(normalized) ||
    normalized === 'code' ||
    normalized === 'state' ||
    /(?:token|secret|password|passwd|credentials?|(?:api|access|private|secret|signing|session|auth)key)$/.test(
      normalized,
    )
  )
}

const propertyNames = (jsonSchema: unknown, names: string[] = []): string[] => {
  if (typeof jsonSchema !== 'object' || jsonSchema === null) return names
  const { properties } = jsonSchema as { properties?: object }
  if (properties) names.push(...Object.keys(properties))
  for (const child of Object.values(jsonSchema)) propertyNames(child, names)
  return names
}

export function credentialRoutesOf(router: unknown, path: string[] = []): CredentialRoute[] {
  if (typeof router !== 'object' || router === null) return []
  if (!(router instanceof ProcedureContract)) {
    return Object.entries(router).flatMap(([key, child]) => credentialRoutesOf(child, [...path, key]))
  }
  const takesCredential = (router['~orpc'].inputSchemas ?? []).some((schema) =>
    propertyNames(z.toJSONSchema(schema as z.ZodType, { io: 'input', unrepresentable: 'any' })).some(
      isCredentialInputKey,
    ),
  )
  const kind = getCredentials(router) ?? (takesCredential ? 'secret' : undefined)
  if (!kind) return []
  return [{ template: `/api/v1${getOpenAPIMeta(router)?.path ?? `/${path.join('/')}`}`, kind }]
}

/** Every route whose request carries credentials: its body, query and logs never reach telemetry */
export const CREDENTIAL_ROUTES: ReadonlyArray<CredentialRoute> = [
  ...credentialRoutesOf(appContract),
  ...DIRECT_CREDENTIAL_ROUTES,
]

const routePattern = (template: string) =>
  new RegExp(
    `^${template
      .replace(/[.+?^$()|[\]\\]/g, '\\$&')
      .replace(/\{[^}]+\}/g, '[^/]+')
      .replace(/\/\*$/, '(?:/.*)?')}/?$`,
  )

const CREDENTIAL_ROUTE_PATTERNS = CREDENTIAL_ROUTES.map((route) => ({
  ...route,
  pattern: routePattern(route.template),
}))

const matchesCredentialRoute = (path: string, kind?: CredentialKind) =>
  CREDENTIAL_ROUTE_PATTERNS.some((route) => (kind === undefined || route.kind === kind) && route.pattern.test(path))

/** Routes whose bodies carry a SEGA ID and password */
export const isNetCredentialPath = (path: string) => matchesCredentialRoute(path, 'sega')

/** Routes whose request bodies must never be attached to telemetry */
export const isCredentialPath = (path: string) => matchesCredentialRoute(path)

// --- Registry of the credentials of running requests ---

/** Shorter values are not matched by value (they would filter unrelated text); their keys still are */
const MIN_SECRET_LENGTH = 3
/** How long a credential stays registered after its request let go of it (Sentry sends events asynchronously) */
const RELEASE_GRACE_MS = 30_000
/** The longest a credential stays registered, even if its request never let go (an abandoned stream) */
const MAX_HOLD_MS = 20 * 60_000

const activeSecrets = new Map<string, number>()

/**
 * Registers credential values so telemetry filters them; returns the release function (idempotent). The values stay
 * registered for a grace period after the release, and at most {@link MAX_HOLD_MS}.
 */
export function holdCredentials(values: Iterable<string | undefined | null>): () => void {
  const held = [...new Set([...values].filter((value): value is string => typeof value === 'string'))].filter(
    (value) => value.length >= MIN_SECRET_LENGTH,
  )
  for (const value of held) activeSecrets.set(value, (activeSecrets.get(value) ?? 0) + 1)
  let released = false
  const drop = () => {
    for (const value of held) {
      const count = (activeSecrets.get(value) ?? 1) - 1
      if (count > 0) activeSecrets.set(value, count)
      else activeSecrets.delete(value)
    }
  }
  const ceiling = setTimeout(() => release(), MAX_HOLD_MS)
  ceiling.unref?.()
  const release = () => {
    if (released) return
    released = true
    clearTimeout(ceiling)
    const timer = setTimeout(drop, RELEASE_GRACE_MS)
    timer.unref?.()
  }
  return release
}

/** Number of credential values registered right now (tests) */
export const heldCredentialCount = () => activeSecrets.size

/**
 * `value` with every registered credential, the values of credential query parameters, the secret path segments of
 * `SECRET_URL_PATHS` (api-contract) and the parameters of a failed drizzle query replaced
 */
export function scrubString(value: string): string {
  let result = value.includes('=') ? value.replace(CREDENTIAL_QUERY_PATTERN, `$1$2=${FILTERED}`) : value
  result = scrubSecretPathSegments(result)
  result = scrubAgentTokens(result)
  if (result.includes('\nparams: ')) result = result.replace(QUERY_PARAMETERS_PATTERN, `$1${FILTERED}`)
  if (activeSecrets.size === 0) return result
  // longest first, so a password containing the SEGA ID is replaced whole
  for (const secret of [...activeSecrets.keys()].sort((a, b) => b.length - a.length)) {
    if (result.includes(secret)) result = result.split(secret).join(FILTERED)
  }
  return result
}

/** A URL (or path) with the values of its credential query parameters replaced */
export function scrubUrl(value: string): string {
  const scrubbed = scrubString(value)
  const query = scrubbed.indexOf('?')
  if (query < 0) return scrubbed
  const params = scrubbed.slice(query + 1).split('&')
  return (
    scrubbed.slice(0, query + 1) +
    params
      .map((param) => {
        const [key = ''] = param.split('=', 1)
        return CREDENTIAL_QUERY_PARAMETERS.has(decodeSafe(key).toLowerCase()) ? `${key}=${FILTERED}` : param
      })
      .join('&')
  )
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export interface ScrubOptions {
  /** Also treat `id` / `sid` as credentials (maimai NET routes) */
  netRoute?: boolean
}

const MAX_DEPTH = 24

/**
 * A deep copy of `value` with credential keys and registered credential values replaced. Errors become plain
 * errors with scrubbed messages and stacks. Cycles and very deep values are cut.
 */
export function scrubValue<T>(value: T, options: ScrubOptions = {}): T {
  const seen = new WeakSet<object>()
  const isCredentialKey = (key: string) => {
    const normalized = normalizeKey(key)
    return CREDENTIAL_KEYS.has(normalized) || (options.netRoute === true && NET_ROUTE_CREDENTIAL_KEYS.has(normalized))
  }
  const walk = (current: unknown, depth: number): unknown => {
    if (typeof current === 'string') return scrubString(current)
    if (current === null || typeof current !== 'object') return current
    if (depth > MAX_DEPTH || seen.has(current)) return FILTERED
    seen.add(current)
    if (current instanceof Error) {
      const copy = new Error(scrubString(current.message))
      copy.name = current.name
      copy.stack = current.stack === undefined ? undefined : scrubString(current.stack)
      return copy
    }
    if (current instanceof Date) return current
    if (Array.isArray(current)) return current.map((item) => walk(item, depth + 1))
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(current)) {
      result[key] = isCredentialKey(key) && item !== null && item !== undefined ? FILTERED : walk(item, depth + 1)
    }
    return result
  }
  return walk(value, 0) as T
}

// --- Sentry ---

interface SentryRequestLike {
  url?: string
  data?: unknown
  cookies?: unknown
  headers?: Record<string, string>
  query_string?: unknown
}

interface SentryEventLike {
  request?: SentryRequestLike
  transaction?: string
  breadcrumbs?: SentryBreadcrumbLike[]
  [key: string]: unknown
}

interface SentryBreadcrumbLike {
  message?: string
  data?: Record<string, unknown>
  [key: string]: unknown
}

/** Scrubs a Sentry event (an error or a transaction) in place and returns it (`beforeSend`) */
export function scrubSentryEvent<T extends object>(input: T): T {
  const event = input as unknown as SentryEventLike
  const path = pathOf(event.request?.url ?? event.transaction)
  const netRoute = isNetCredentialPath(path)
  if (event.request) {
    if (isCredentialPath(path)) delete event.request.data
    delete event.request.cookies
    if (typeof event.request.url === 'string') event.request.url = scrubUrl(event.request.url)
    if (typeof event.request.query_string === 'string') {
      event.request.query_string = scrubUrl(`?${event.request.query_string}`).slice(1)
    } else if (event.request.query_string !== undefined) {
      event.request.query_string = FILTERED
    }
  }
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map((crumb) => scrubSentryBreadcrumb(crumb, netRoute))
  for (const key of Object.keys(event)) {
    if (key === 'breadcrumbs') continue
    event[key] = scrubValue(event[key], { netRoute })
  }
  // A JSON parse error quotes the text around the bad token, which on a credential route can be a credential that no
  // request has registered yet (it never parsed): drop its message whole
  if (isCredentialPath(path)) {
    const exception = event.exception as { values?: Array<{ type?: string; value?: string }> } | undefined
    for (const entry of exception?.values ?? []) {
      if (entry.type === 'SyntaxError' && entry.value !== undefined) entry.value = FILTERED
    }
  }
  return input
}

/** Scrubs a breadcrumb in place and returns it (`beforeBreadcrumb`) */
export function scrubSentryBreadcrumb<T extends object>(input: T, netRoute = false): T {
  const breadcrumb = input as unknown as SentryBreadcrumbLike
  if (typeof breadcrumb.message === 'string') breadcrumb.message = scrubString(breadcrumb.message)
  if (breadcrumb.data) {
    const data = scrubValue(breadcrumb.data, { netRoute })
    if (typeof data.url === 'string') data.url = scrubUrl(data.url)
    breadcrumb.data = data
  }
  return input
}

/** Scrubs a Sentry log (console integration, evlog's Sentry drain) in place and returns it (`beforeSendLog`) */
export function scrubSentryLog<T extends { message?: unknown; attributes?: Record<string, unknown> }>(log: T): T {
  if (typeof log.message === 'string') log.message = scrubString(log.message)
  if (log.attributes) log.attributes = scrubValue(log.attributes)
  return log
}

// --- evlog ---

type LoggerLike = object

/**
 * The request logger with every argument scrubbed before it reaches evlog: on the credential routes nothing logged
 * through `c.get('log')` (fields, errors, messages) can carry a credential.
 */
export function scrubbingLogger<T extends LoggerLike>(logger: T, options: ScrubOptions): T {
  const wrapped = new Set(['set', 'error', 'info', 'warn', 'emit'])
  return new Proxy(logger, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver)
      if (typeof property !== 'string' || !wrapped.has(property) || typeof value !== 'function') return value
      return (...args: unknown[]) => (value as (...a: unknown[]) => unknown).apply(target, scrubValue(args, options))
    },
  })
}

// --- PostHog ---

/** A PostHog event without credential properties (the backend never sends any; this keeps it so) */
export function scrubAnalyticsEvent<T>(event: T): T {
  return scrubValue(event)
}

// --- Hono middleware ---

/** Bodies larger than this are not read ahead (the NET bodies are a few hundred bytes) */
const MAX_PEEKED_BODY_BYTES = 16 * 1024

/** String values of the SEGA ID and password fields of a JSON body */
function credentialValuesOf(body: unknown): string[] {
  if (body === null || typeof body !== 'object') return []
  const values: string[] = []
  for (const [key, value] of Object.entries(body)) {
    const normalized = normalizeKey(key)
    if (typeof value !== 'string') continue
    if (CREDENTIAL_KEYS.has(normalized) || NET_ROUTE_CREDENTIAL_KEYS.has(normalized)) values.push(value)
  }
  return values
}

async function peekCredentials(request: Request): Promise<string[]> {
  if (request.method !== 'POST' || !request.body) return []
  const length = Number.parseInt(request.headers.get('content-length') ?? '', 10)
  if (!Number.isFinite(length) || length > MAX_PEEKED_BODY_BYTES) return []
  try {
    return credentialValuesOf(await request.clone().json())
  } catch {
    return []
  }
}

/**
 * Hono middleware of the credential routes ({@link isCredentialPath}). Register it after
 * evlog. It registers the request's SEGA ID and password (read ahead from a small JSON body) for value scrubbing
 * while the handler runs, and replaces the request logger with a scrubbing one, so no field, error or message the
 * route logs carries a credential. Request bodies are never logged by evlog itself; Sentry is told not to attach
 * them (`ignoreIncomingRequestBody`) and drops them in `beforeSend`.
 *
 * Streaming handlers (SSE) hold their own credentials for the stream's lifetime: this middleware lets go when the
 * handler returns its response.
 */
export const credentialHygiene: MiddlewareHandler = async (c, next) => {
  const release = holdCredentials(await peekCredentials(c.req.raw))
  const netRoute = isNetCredentialPath(c.req.path)
  const log = c.get('log') as LoggerLike | undefined
  if (log) c.set('log', scrubbingLogger(log, { netRoute }))
  try {
    await next()
    // evlog logs the error Hono kept (`c.error`) with its own logger once the handlers return: keep a scrubbed copy
    if (c.error) c.error = scrubValue(c.error, { netRoute })
  } finally {
    release()
  }
}