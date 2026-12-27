import * as Sentry from '@sentry/node'
import { COMMON_ERROR_STATUS_MAP, ORPCError } from '@orpc/server'
import { Cause } from 'effect'
import { config, currentEnvironment } from '../../config'
import { DatabaseError } from '../../db/errors'
import { isExpectedRequestEnd } from '../../request-runner'
import { WalletUnavailable } from '../../services/wallet/errors'
import { NetImportError, type NetImportErrorCode } from './client'
import {
  isCredentialPath,
  pathOf,
  scrubSentryBreadcrumb,
  scrubSentryEvent,
  scrubSentryLog,
} from '../credential-hygiene'

export type FailureClass = { readonly report: false } | { readonly report: true; readonly tags: Record<string, string> }

const EXPECTED_NET_CODES: ReadonlySet<NetImportErrorCode> = new Set<NetImportErrorCode>([
  'INVALID_CREDENTIALS',
  'LOGIN_RESTRICTED',
  'NET_MAINTENANCE',
  'AIME_CARD_UNAVAILABLE',
])
const EXPECTED_MESSAGES = [
  'Invalid parameters',
  'QQ parameter is required',
  'Friend code parameter is required',
  'invalid credentials',
  'Failed to fetch',
]

/** An error and its causes, outermost first: `.cause` links and the squashed failure of an Effect `Cause`. */
const causeChain = (error: unknown): unknown[] => {
  const chain: unknown[] = []
  for (let link = error; link !== null && link !== undefined && chain.length < 8;) {
    chain.push(link)
    link = Cause.isCause(link)
      ? Cause.squash(link)
      : typeof link === 'object'
        ? (link as { cause?: unknown }).cause
        : undefined
  }
  return chain
}

const isExpectedLink = (link: unknown) =>
  isExpectedRequestEnd(link) ||
  link instanceof WalletUnavailable ||
  (link instanceof NetImportError && EXPECTED_NET_CODES.has(link.code)) ||
  (link instanceof Error && EXPECTED_MESSAGES.some((message) => link.message.includes(message)))

/**
 * An upstream integration this server has no credentials for (maishift, LXNS, Diving-Fish, Kamaitachi without their
 * keys), answered 503 with `data.reason: 'not_configured'`. It is the server's configuration, not a failure: every try
 * answers the same until an operator sets the key (DXRATING-BACKEND-3B).
 */
const isNotConfiguredAnswer = (error: ORPCError<string, unknown>) =>
  error.code === 'SERVICE_UNAVAILABLE' && (error.data as { reason?: unknown } | undefined)?.reason === 'not_configured'

/**
 * Decides whether a failure reaches Sentry. The outermost error is what the client was answered, so an `ORPCError`
 * with a 4xx status is not reported. Neither is a failure with an expected one anywhere in its cause chain: the client
 * left, the server is shutting down, a maimai NET account state, no Wallet certificate, invalid input. A reported failure is tagged with the
 * database operation and failure reason (a `DatabaseError` holds nothing else) and with the maimai NET code, step and
 * error code found down its chain. No tag holds query text, parameters, URLs or credentials.
 */
export function classifyFailure(error: unknown): FailureClass {
  if (error instanceof ORPCError) {
    const status = COMMON_ERROR_STATUS_MAP[error.code as keyof typeof COMMON_ERROR_STATUS_MAP] ?? 500
    if (status >= 400 && status < 500) return { report: false }
    if (isNotConfiguredAnswer(error)) return { report: false }
  }
  const chain = causeChain(error)
  if (chain.some(isExpectedLink)) return { report: false }

  const database = chain.find((link) => link instanceof DatabaseError)
  const net = chain.find((link) => link instanceof NetImportError)
  return {
    report: true,
    tags: {
      ...(database ? { 'db.operation': database.operation } : {}),
      ...(database ? { 'db.error': database.reason } : {}),
      ...(net ? { 'net.code': net.code } : {}),
      ...(net?.step ? { 'net.step': net.step } : {}),
      ...(net?.netErrorCode ? { 'net.error_code': net.netErrorCode } : {}),
    },
  }
}

/**
 * The tags `classifyFailure` gives a reported failure (database operation, SQL error reason, maimai NET codes), for a
 * log line; an expected failure has none. Like the Sentry tags, they hold no query text or parameters.
 */
export const failureTags = (error: unknown): Record<string, string> => {
  const failure = classifyFailure(error)
  return failure.report ? failure.tags : {}
}

/**
 * The client left: the request signal is aborted and the failure is its own reason (the Node adapter aborts with the
 * socket error as a string, "Error: aborted", which oRPC rethrows), an `AbortError` it caused, or the request runner's
 * client-closed error. Any other failure of an aborted request is still a failure.
 */
export const isClientAbort = (error: unknown, signal: AbortSignal | undefined): boolean => {
  if (!signal?.aborted) return false
  if (error === signal.reason) return true
  return (error instanceof Error && error.name === 'AbortError') || isExpectedRequestEnd(error)
}

type ReportContext = {
  readonly tags?: Record<string, string | undefined>
  readonly contexts?: Record<string, Record<string, unknown>>
  readonly extra?: Record<string, unknown>
  readonly level?: Sentry.SeverityLevel
  /** Groups the events into one issue whatever their message, e.g. a recurring alarm whose message carries a number */
  readonly fingerprint?: string[]
  /** The request's signal, so a failure caused by the client leaving is not reported. */
  readonly signal?: AbortSignal | undefined
}

/** Sends a failure to Sentry unless the client left or `classifyFailure` expects it, and says whether it did. */
export function reportFailure(error: unknown, { signal, ...context }: ReportContext = {}): boolean {
  if (isClientAbort(error, signal)) {
    Sentry.addBreadcrumb({ category: 'request', level: 'info', message: 'Aborted by the client', data: context.tags })
    return false
  }
  if (!classifyFailure(error).report) return false
  Sentry.captureException(error, context)
  return true
}

/**
 * `reportFailure` for work that belongs to no request, such as a background loop. Effect resumes a fiber from whatever
 * callback woke its scheduler, often a request's, so the current Sentry scopes and active span there are a stranger's:
 * the first catalog freshness event carried a crawler's IP, URL and transaction (DXRATING-BACKEND-31). This reports from
 * empty scopes, with no active span, on the same client.
 */
export function reportBackgroundFailure(error: unknown, context: Omit<ReportContext, 'signal'> = {}): boolean {
  const client = Sentry.getClient()
  const isolationScope = new Sentry.Scope()
  const scope = new Sentry.Scope()
  isolationScope.setClient(client)
  scope.setClient(client)
  return Sentry.withActiveSpan(null, () =>
    Sentry.withIsolationScope(isolationScope, () => Sentry.withScope(scope, () => reportFailure(error, context))),
  )
}

const isCredentialRoute = (value: string | undefined) => isCredentialPath(pathOf(value))
/** A comment's text may be refused by moderation, so no event or trace of the request keeps it (#840) */
const hasPrivateBody = (url: string) => isCredentialRoute(url) || pathOf(url) === '/api/v1/comments'

function withoutBody<T extends Record<string, unknown>>(data: T | undefined): T | undefined {
  if (!data) return data
  const copy = { ...data }
  for (const key of Object.keys(copy)) {
    if (/body|payload|request\.data/i.test(key)) delete copy[key]
  }
  return copy
}

type ScrubbableEvent = Pick<Sentry.Event, 'request' | 'transaction' | 'contexts' | 'spans' | 'breadcrumbs'>

/** Drops request bodies (and body-like span or breadcrumb attributes) of the credential routes from an event. */
export function scrubCredentialBodies<E extends ScrubbableEvent>(event: E): E {
  const traceData = event.contexts?.trace?.data as Record<string, unknown> | undefined
  const sensitive =
    isCredentialRoute(event.request?.url) ||
    isCredentialRoute(event.transaction) ||
    isCredentialRoute(typeof traceData?.['url.path'] === 'string' ? traceData['url.path'] : undefined) ||
    isCredentialRoute(typeof traceData?.['http.target'] === 'string' ? traceData['http.target'] : undefined)
  if (!sensitive) return event
  const scrubbed = { ...event }
  if (scrubbed.request) {
    const { data: _data, ...request } = scrubbed.request
    scrubbed.request = request
  }
  if (scrubbed.contexts?.trace) {
    scrubbed.contexts = {
      ...scrubbed.contexts,
      trace: { ...scrubbed.contexts.trace, data: withoutBody(traceData) },
    } as typeof scrubbed.contexts
  }
  if (scrubbed.spans) scrubbed.spans = scrubbed.spans.map((span) => ({ ...span, data: withoutBody(span.data) ?? {} }))
  if (scrubbed.breadcrumbs) {
    scrubbed.breadcrumbs = scrubbed.breadcrumbs.map((breadcrumb) => ({
      ...breadcrumb,
      data: withoutBody(breadcrumb.data),
    }))
  }
  return scrubbed
}

/** The backend's Sentry options; `initSentry` uses them in production, tests with an in-memory transport. */
export function sentryOptions({
  dsn,
  environment,
  release,
}: {
  dsn: string
  environment: string
  release: string | undefined
}): Sentry.NodeOptions {
  return buildSentryOptions(environment, { dsn, release })
}

/**
 * The Sentry options of the backend. Credential hygiene (design §7.2): request bodies of the credential routes are
 * never attached (`ignoreIncomingRequestBody`), and every event, breadcrumb and log is scrubbed of credential keys
 * (`password`, tokens, cookies, Authorization, the SEGA ID on the NET routes) and of the credentials of running NET
 * requests before it leaves the process.
 */
export function buildSentryOptions(
  environment: string,
  overrides: Partial<Sentry.NodeOptions> = {},
): Sentry.NodeOptions {
  return {
    environment,
    sendDefaultPii: true,
    enableLogs: true,
    integrations: [
      Sentry.httpIntegration({
        ignoreIncomingRequestBody: hasPrivateBody,
      }),
      // Send console.log, console.warn, and console.error calls as logs to Sentry
      Sentry.consoleLoggingIntegration({ levels: ['log', 'warn', 'error'] }),
    ],
    // Performance monitoring
    // Every MCP request is traced (a span per MCP message); the rest at 10%
    tracesSampler: ({ name, inheritOrSampleWith }) =>
      /\/mcp(?:\?|$|\s)/.test(name) ? 1.0 : inheritOrSampleWith(environment === 'production' ? 0.1 : 1.0),
    beforeSend(event, hint) {
      const failure = classifyFailure(hint.originalException)
      if (!failure.report) return null
      event.tags = { ...event.tags, ...failure.tags }
      return scrubCredentialBodies(scrubSentryEvent(event))
    },
    beforeBreadcrumb(breadcrumb) {
      return scrubSentryBreadcrumb(breadcrumb)
    },
    beforeSendLog(log) {
      return scrubSentryLog(log)
    },
    // Configure which transactions to capture
    beforeSendTransaction(event) {
      // Filter out health check transactions
      if (event.transaction === 'GET /') {
        return null
      }
      return scrubCredentialBodies(scrubSentryEvent(event))
    },
    ...overrides,
  }
}

/**
 * The deployed service's public origin, the API host the web's release build signs in against (`VITE_BETTER_AUTH_URL`
 * in `.github/workflows/release.yml`). Production OAuth callbacks, passkeys and the cross-subdomain cookie need the
 * deployed `BETTER_AUTH_URL` to be exactly this origin.
 */
export const DEPLOYED_ORIGIN = 'https://miruku.dxrating.net'

/** Whether `url` names the deployed service's origin (any path; host case and a trailing dot aside). */
export const isDeployedOrigin = (url: string): boolean => {
  try {
    const parsed = new URL(url)
    parsed.hostname = parsed.hostname.replace(/\.$/, '')
    return parsed.origin === DEPLOYED_ORIGIN
  } catch {
    return false
  }
}

export type SentrySetup =
  | { readonly enabled: false; readonly reason: string }
  | {
      readonly enabled: true
      readonly environment: 'production' | 'local'
      readonly dsn: string
      readonly release: string | undefined
    }

/** The release of every `local` report. */
export const LOCAL_RELEASE = 'dxrating-backend@local'

const DEFAULT_DSN = 'https://e5561152e48961e6e43918588a750ebb@o4506648698683392.ingest.us.sentry.io/4511009913765888'

/**
 * Where the backend reports. Only the deployed service reports as `production`: `NODE_ENV=production` alone is not
 * enough, because the production image also runs on other machines (gekichumai/meta#148), and their errors (a
 * database without the catalog tables, a stale catalog) would read as production outages. The deployed service is
 * the one whose `BETTER_AUTH_URL` is `DEPLOYED_ORIGIN`. Any other production build (a workstation, a staging host)
 * stays silent unless `SENTRY_DSN` is set, and then reports as `local`. A copy run with the production settings
 * themselves, or on a machine whose hosts file points the deployed host at itself, can't be told apart this way;
 * that needs a variable only the deployment sets (meta#148).
 */
export const sentrySetupOf = (settings: {
  readonly nodeEnv: string
  readonly authUrl: string
  readonly sentryDsn: string | undefined
  readonly sentryRelease: string | undefined
  readonly gitCommit: string | undefined
}): SentrySetup => {
  if (settings.nodeEnv !== 'production') {
    return { enabled: false, reason: `Sentry disabled in ${settings.nodeEnv} environment` }
  }
  if (isDeployedOrigin(settings.authUrl)) {
    const release =
      settings.sentryRelease ||
      (settings.gitCommit && settings.gitCommit !== 'unknown' ? `dxrating-backend@${settings.gitCommit}` : undefined)
    return { enabled: true, environment: 'production', dsn: settings.sentryDsn || DEFAULT_DSN, release }
  }
  // A local run reports under its own release, never the image's: an unset release would fall back to the
  // SENTRY_RELEASE the Dockerfile sets, and reopen as regressions the issues the production release resolved
  if (settings.sentryDsn)
    return { enabled: true, environment: 'local', dsn: settings.sentryDsn, release: LOCAL_RELEASE }
  return {
    enabled: false,
    reason: `Sentry disabled: BETTER_AUTH_URL is not ${DEPLOYED_ORIGIN}, so this is not the deployed service (set SENTRY_DSN to report as local)`,
  }
}

// Initialize Sentry configuration
export function initSentry() {
  const settings = currentEnvironment()
  const setup = sentrySetupOf({
    nodeEnv: config.nodeEnv,
    authUrl: config.auth.url,
    sentryDsn: settings.SENTRY_DSN,
    sentryRelease: settings.SENTRY_RELEASE,
    gitCommit: settings.GIT_COMMIT,
  })

  if (!setup.enabled) {
    console.log(setup.reason)
    return
  }

  Sentry.init(buildSentryOptions(setup.environment, { dsn: setup.dsn, release: setup.release }))

  console.log(`Sentry initialized with environment: ${setup.environment}, release: ${setup.release}`)
}

// Export Sentry for direct access
export { Sentry }

/**
 * Sends a message without the request it came from. Sentry attaches the request body and the sender's cookies and
 * address to every event of a request (`sendDefaultPii`), so leaving a field out of `extra` does not keep it out.
 */
export const captureWithoutRequest = (
  message: string,
  context: Pick<Sentry.Event, 'level' | 'fingerprint' | 'tags' | 'extra'>,
) =>
  Sentry.withScope((scope) => {
    scope.addEventProcessor((event) => {
      delete event.request
      delete event.user
      return event
    })
    return Sentry.captureMessage(message, context)
  })