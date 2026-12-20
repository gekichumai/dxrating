import { Hono, type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { createMiddleware } from 'hono/factory'
import { routePath } from 'hono/route'
import { etag, RETAINED_304_HEADERS } from 'hono/etag'
import { z } from 'zod'
import { Authentication } from './auth'
import { viewerFromSession } from './proofs/viewer-is'
import { Clock, Data, Effect, Option } from 'effect'
import { HttpBody } from 'effect/http'
import { appRuntime, runApp, superviseApp } from './runtime'
import { refuseWhileDraining } from './lifecycle'
import { ClientClosedRequestError, isExpectedRequestEnd } from './request-runner'
import { HttpClient } from './services/http-client'
import { getBuildInfo } from './version'
import { dailyPuzzleNumberAt, type SongCatalogSource } from '@gekichumai/maimai-domain'
import { createOneshotHandler } from './services/functions/oneshot-renderer/index'
import {
  v0Handler as fetchNetRecordsV0Handler,
  v1Handler as fetchNetRecordsV1Handler,
} from './services/functions/fetch-net-records/index'
import { evlog, type EvlogVariables } from 'evlog/hono'
import type { MiddlewareHandler } from 'hono'
import { drain } from './logger'
import { appRouter, type ApiContext } from './router'
import { AppConfig, config } from './config'
import { OpenAPIHandler } from '@orpc/openapi/fetch'
import { COMMON_ERROR_STATUS_MAP, OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { RequestHeadersHandlerPlugin, ResponseHeadersHandlerPlugin } from '@orpc/server/plugins'
import { onError, ORPCError } from '@orpc/server'
import { reportFailure } from './lib/functions/sentry'
import { reportProcedureError } from './orpc-error-reporting'
import { Database } from './db/index'
import {
  compressCatalogBody,
  createDxdataEffect,
  createPostgresDxdataEffects,
  ifNoneMatchMatches,
} from './services/dxdata'
import { createDxdataV2Store, DXDATA_V2_CACHE_TAG } from './services/dxdata-v2'
import { createCommunityOverlayHandler, readListsThrough } from './services/dxdata-v2-community'
import { getChartPuzzleRuntime } from './services/chart-puzzle/runtime'
import type { ChartPuzzleStage, ChartPuzzleTheme } from './services/chart-puzzle/render'
import type { Song } from '@gekichumai/dxdata'
import { addPublishedDxdataToOpenApi } from './services/dxdata-openapi'
import { applyApiPolicyToOpenApi } from './services/api-policy'
import { addPublicApiExamplesToOpenApi } from './services/openapi-examples'
import {
  ApiUsage,
  classifyCaller,
  classifyUserAgent,
  createRouteResolver,
  isTrackedApiPath,
  readClientId,
} from './services/api-usage'
import { appContract } from './contract'
import {
  API_CLIENT_HEADER,
  APP_UPDATE_PLATFORMS,
  appUpdatePath,
  ARCADE_VENUES_PATH,
  CHART_PUZZLE_IMAGE_PATH_PREFIX,
  CLOUD_SAVE_EXPECTED_USER_HEADER,
  CLOUD_SAVE_NET_IMPORT_ROUTE,
  CORS_GROUP_PATHS,
  corsGroupFor,
  DXDATA_PATH,
  DXDATA_V2_COMMUNITY_PATH,
  DXDATA_V2_PATH,
  isPublicSpecProcedure,
  SECRET_URL_PATH_GLOBS,
  MCP_PATH,
  MCP_SERVER_CARD_PATH,
  MY_MCP_PATH,
  OAUTH_AUTH_SERVER_METADATA_PATH,
  OAUTH_PROTECTED_RESOURCE_MY_MCP_PATH,
  OAUTH_PROTECTED_RESOURCE_PATH,
  OAUTH_REGISTER_PATH,
  OAUTH_REVOKE_PATH,
  OAUTH_TOKEN_PATH,
} from '@gekichumai/api-contract'
import { cors } from './cors'
import { APP_UPDATE_CACHE_TAG } from './services/app-update'
import { credentialHygiene, holdCredentials, isCredentialPath } from './lib/credential-hygiene'
import { netImportHandler } from './services/cloud-save/net-import-route'
import { McpCatalogSource } from './services/application'
import { authenticateAgentBearer, parseBearerToken } from './services/agent-io/auth'
import { requestOriginFromHeaders } from './services/oauth-as/resource'
import {
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
  exchangeToken,
  OAuthProtocolError,
  registerDcrClient,
  revokeToken,
  takeDcrRateLimit,
  type TokenEndpointParams,
} from './services/oauth-as/service'
import type { AgentAuthError, AuthenticatedAgent } from './services/agent-io/principal'
import {
  clientKey,
  createRateLimiter,
  handleMcpRequest,
  jsonRpcError,
  MCP_RATE_LIMIT,
  rateLimited,
} from './services/mcp/http'
import type { PersonalMcpContext } from './services/mcp/personal-tools'
import { guideResponse, guideView, isMcpHost } from './services/mcp/guide'
import { API_DOCS_CSP, API_DOCS_HTML, API_JSON_CSP, isJsonContentType } from './services/api-docs'
import { serverCardResponse } from './services/mcp/listing'
import { McpUsage, observeMcpRequest, rateLimitedTelemetry, reportMcpInternalError } from './services/mcp/telemetry'
import { isPrefetchOrBot, McpAnalyticsService, mcpLogFields, sanitizeVia } from './services/mcp/analytics'
import { clientAddress } from './services/mcp/client-key'
import { FeatureFlags } from './services/feature-flags'
import { cloudSaveRateLimits } from './services/rate-limit'
import { exportChunks, exportHeaders, tryAcquireExportSlot } from './services/cloud-save/export'
import { orpcErrorResponse } from './lib/orpc-error-response'
import { expectedUserFailure } from './orpc-middleware'
import { CLOUD_SAVE_BODY_LIMIT_BYTES, CLOUD_SAVE_LARGE_BODY_LIMIT_BYTES } from './services/cloud-save/limits'
class HttpAdapterError extends Data.TaggedError('HttpAdapterError')<{
  readonly operation: string
  readonly cause: unknown
}> {}

const app = new Hono<EvlogVariables>()

/**
 * Refuses request bodies over `maxSize` bytes before buffering: at once when `Content-Length` says so,
 * otherwise (a chunked upload) by counting the bytes as the handler reads them and answering with `makeTooLargeResponse`.
 */
const bodySizeLimitOf = (maxSize: number, makeTooLargeResponse: () => Response) =>
  createMiddleware(async (c, next) => {
    const tooLarge = () => {
      // The rest of the upload is not read: close the connection after the answer (Node), so a client does not send
      // its next request on a connection the server is about to drop
      const outgoing = (c.env as { outgoing?: { shouldKeepAlive?: boolean } } | undefined)?.outgoing
      if (outgoing) outgoing.shouldKeepAlive = false
      return makeTooLargeResponse()
    }
    const body = c.req.raw.body
    if (!body) return next()
    const contentLength = c.req.raw.headers.get('content-length')
    if (contentLength !== null && !c.req.raw.headers.has('transfer-encoding')) {
      if (Number.parseInt(contentLength, 10) > maxSize) return tooLarge()
      return next()
    }
    let size = 0
    let exceeded = false
    const counted = body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          size += chunk.byteLength
          if (size > maxSize) {
            exceeded = true
            controller.error(new Error('Payload Too Large'))
            return
          }
          controller.enqueue(chunk)
        },
      }),
    )
    c.req.raw = new Request(c.req.raw, { body: counted, duplex: 'half' } as RequestInit)
    await next()
    if (exceeded) {
      // keep the headers other middleware set, but not the body headers of the handler's answer
      const previous = c.res
      const response = tooLarge()
      for (const [key, value] of previous.headers) {
        if (key !== 'content-type' && key !== 'content-length' && key !== 'set-cookie') response.headers.set(key, value)
      }
      c.res = undefined
      c.res = response
    }
  })

const cloudSaveBodyLimitOf = (maxSize: number) =>
  bodySizeLimitOf(maxSize, () =>
    orpcErrorResponse(new ORPCError('PAYLOAD_TOO_LARGE', { message: `The request body is over ${maxSize} bytes` })),
  )
const cloudSaveBodyLimit = cloudSaveBodyLimitOf(CLOUD_SAVE_BODY_LIMIT_BYTES)
const largeCloudSaveBodyLimit = cloudSaveBodyLimitOf(CLOUD_SAVE_LARGE_BODY_LIMIT_BYTES)
const OAUTH_MAX_BODY_BYTES = 16 * 1024
const oauthBodyLimit = bodySizeLimitOf(OAUTH_MAX_BODY_BYTES, () =>
  oauthJsonResponse(
    { error: 'invalid_request', error_description: `The request body is over ${OAUTH_MAX_BODY_BYTES} bytes.` },
    413,
  ),
)
const isLargeCloudSaveUpload = (path: string) => /^\/api\/v1\/saves\/[^/]+\/(replace|client-imports)$/.test(path)

const API_CATALOG_PROFILE_URL = 'https://www.rfc-editor.org/info/rfc9727'
const API_CATALOG_CONTENT_TYPE = `application/linkset+json; profile="${API_CATALOG_PROFILE_URL}"`
const ARCADE_VENUES_BROWSER_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=60, stale-if-error=86400'
// Nothing purges the edge when venues change, so it revalidates every 5 minutes in the background with the ETag.
// Longer than dxdata's 60s because each revalidation rebuilds and hashes the full body to compare ETags.
const ARCADE_VENUES_CDN_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=86400, stale-if-error=604800'
const ARCADE_VENUES_RETAINED_304_HEADERS = [
  ...RETAINED_304_HEADERS,
  'last-modified',
  'cdn-cache-control',
  'cloudflare-cdn-cache-control',
  'cache-tag',
  'access-control-allow-origin',
  'access-control-expose-headers',
]
const PUBLIC_LIST_CACHE_TAGS: Record<string, string> = {
  '/api/v1/tags': 'tags',
  '/api/v1/aliases': 'aliases',
  '/api/v1/announcements': 'announcements',
  ...Object.fromEntries(APP_UPDATE_PLATFORMS.map((platform) => [appUpdatePath(platform), APP_UPDATE_CACHE_TAG])),
}
// Browsers always revalidate, which the edge answers with a 304, so a client that refetches right after its own
// write is never held on a copy in its own cache. The edge keeps a copy for a minute and then revalidates it in the
// background, so a new tag or alias reaches everyone within a few minutes; mutations also clear the server cache.
const PUBLIC_LIST_BROWSER_CACHE_CONTROL = 'public, no-cache'
const PUBLIC_LIST_CDN_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300, stale-if-error=86400'
const PUBLIC_LIST_RETAINED_304_HEADERS = [
  ...RETAINED_304_HEADERS,
  'cdn-cache-control',
  'cloudflare-cdn-cache-control',
  'cache-tag',
  'access-control-allow-origin',
  'access-control-expose-headers',
]

const getRequestOrigin = (c: Context) => {
  const requestUrl = new URL(c.req.url)
  return requestOriginFromHeaders(c.req.raw.headers, requestUrl.origin) ?? requestUrl.origin
}

const buildApiCatalog = (origin: string) => ({
  linkset: [
    {
      anchor: `${origin}/api/v1`,
      'service-desc': [
        {
          href: `${origin}/spec.json`,
          type: 'application/vnd.oai.openapi+json',
        },
      ],
      'service-doc': [
        {
          href: `${origin}/docs`,
          type: 'text/html',
        },
        {
          href: 'https://dxrating.net/developers',
          type: 'text/html',
        },
      ],
      describedby: [
        {
          href: 'https://dxrating.net/llms.txt',
          type: 'text/markdown',
        },
      ],
      status: [
        {
          href: `${origin}/health`,
          type: 'application/json',
        },
      ],
    },
  ],
})

const setApiCatalogHeaders = (c: Context) => {
  c.header('Content-Type', API_CATALOG_CONTENT_TYPE)
  c.header('Vary', 'Host, X-Forwarded-Host, X-Forwarded-Proto')
  c.header(
    'Link',
    [
      `</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"; profile="${API_CATALOG_PROFILE_URL}"`,
      '</spec.json>; rel="service-desc"; type="application/vnd.oai.openapi+json"',
      '</docs>; rel="service-doc"; type="text/html"',
      '<https://dxrating.net/developers>; rel="service-doc"; type="text/html"',
      '<https://dxrating.net/llms.txt>; rel="describedby"; type="text/markdown"',
    ].join(', '),
  )
}

/**
 * A request that ended because the client closed the connection (nobody reads this response; 499 is nginx's code
 * for it) or because the server is shutting down (503, so the proxy retries elsewhere). Logged at info, not sent to
 * Sentry: neither is a server fault.
 */
const expectedRequestEnd = (c: Context, error: Error) => {
  c.get('log')?.info({ request_end: error.name })
  if (error instanceof ClientClosedRequestError) return c.body(null, 499 as 400)
  c.header('Connection', 'close')
  return c.json({ status: 'shutting_down' }, 503)
}

// Error handler
app.onError((err, c) => {
  const log = c.get('log')
  const requestId = (log?.getContext() as Record<string, unknown>)?.requestId as string | undefined

  if (err instanceof z.ZodError) {
    return c.json({ error: 'Validation error', details: err.issues, requestId }, 400)
  }

  // The client left before the response finished, or shutdown stopped the request: expected, not reported.
  if (isExpectedRequestEnd(err)) return expectedRequestEnd(c, err)

  log?.error(err)
  reportFailure(err, { signal: c.req.raw.signal, tags: { requestId } })

  if (err instanceof HTTPException) {
    return err.getResponse()
  }

  return c.json({ error: 'Internal server error', requestId }, 500)
})

// While the server drains on shutdown, readiness (/health) fails and new requests are refused; in-flight ones finish.
app.use('*', refuseWhileDraining)

app.use('*', cors)

// Request logging
app.use(
  '*',
  evlog({
    drain,
    exclude: [
      '/health',
      '/version',
      '/robots.txt',
      '/docs',
      '/spec.json',
      '/',
      '/.well-known/api-catalog',
      '/api/v1/monitoring/tunnel',
      // Paths that carry a secret, such as Better Auth's mailed reset link (/api/auth/reset-password/<token>). Setting
      // the password (POST /api/auth/reset-password, token in the body) is still logged.
      ...SECRET_URL_PATH_GLOBS,
    ],
  }) as unknown as MiddlewareHandler,
)

// Right after evlog, so the request logger of a credential route is the scrubbing one
app.use('*', (c, next) => (isCredentialPath(c.req.path) ? credentialHygiene(c, next) : next()))

// API usage accounting: classify each request by route template and caller,
// attach the result to the request wide event, and add it to the per-minute
// rollup flushed by the ApiUsage service.
const resolveApiRoute = createRouteResolver(appContract)

app.use('*', (c, next) => {
  if (!isTrackedApiPath(c.req.path)) return next()

  const startedAt = performance.now()
  return runApp(
    Effect.gen(function* () {
      const usage = yield* ApiUsage
      // Evaluated after `next()`: `routePath(c)` then names the handler that
      // produced the response, not merely the last route pattern that matched.
      const record = Effect.suspend(() => {
        const request = {
          route: resolveApiRoute(c.req.method, c.req.path, routePath(c)),
          method: c.req.method,
          status: c.res.status,
          caller: classifyCaller(c.req.header('origin'), c.req.header('referer')),
          userAgentClass: classifyUserAgent(c.req.header('user-agent')),
          clientId: readClientId(c.req.header(API_CLIENT_HEADER)),
        }
        c.get('log')?.set({
          api: {
            route: request.route,
            caller: request.caller,
            ua_class: request.userAgentClass,
            client_id: request.clientId,
          },
        })
        return usage.record(request, performance.now() - startedAt)
      })
      yield* Effect.tryPromise({
        try: next,
        catch: (cause) => new HttpAdapterError({ operation: 'Run API usage middleware', cause }),
      }).pipe(Effect.ensuring(record))
    }),
    { signal: c.req.raw.signal },
  )
})

// Set X-DXRating-Request-ID response header
app.use('*', (c, next) =>
  runApp(
    Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: next,
        catch: (cause) => new HttpAdapterError({ operation: 'Run HTTP middleware', cause }),
      })
      const log = c.get('log')
      const requestId = (log?.getContext() as Record<string, unknown>)?.requestId as string | undefined
      if (requestId && corsGroupFor(c.req.path, c.req.method) !== 'catalog') {
        c.header('X-DXRating-Request-ID', requestId)
      }
    }),
    { signal: c.req.raw.signal },
  ),
)

// The setup guide of the MCP server, on its host only (mcp.dxrating.net): its
// root, /index.md, /llms.txt and /robots.txt. Other hosts fall through.
app.use('*', async (c, next) => {
  const response = guideResponse(c.req.raw)
  if (!response) return next()
  const view = response.ok ? guideView(c.req.raw) : undefined
  const headers = c.req.raw.headers
  if (view && !isPrefetchOrBot(headers)) {
    const socketAddress = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming
      ?.socket?.remoteAddress
    const address = clientAddress(headers, socketAddress)
    // queued only, after the response: a failure of analytics never reaches the visitor
    void runApp(
      Effect.map(McpAnalyticsService, (analytics) =>
        analytics.captureGuideView({
          headers,
          clientAddress: address,
          ...view,
          deployment: config.nodeEnv,
        }),
      ),
    ).catch(() => undefined)
  }
  return response
})

// A conservative Content-Security-Policy for the JSON responses of the API, which load and run nothing; /docs sets
// its own. The MCP host is left alone: its guide sets its own hashed policy, and answers before this middleware.
app.use('*', async (c, next) => {
  await next()
  if (isMcpHost(c.req.raw.headers) || c.res.headers.has('Content-Security-Policy')) return
  if (!isJsonContentType(c.res.headers.get('Content-Type'))) return
  try {
    c.res.headers.set('Content-Security-Policy', API_JSON_CSP)
  } catch {
    // The headers of a response passed through from fetch are immutable.
    c.res = new Response(c.res.body, c.res)
    c.res.headers.set('Content-Security-Policy', API_JSON_CSP)
  }
})

// Root redirect to docs
app.get('/', (c) => c.redirect('/docs'))

// Health endpoint
app.get('/health', (c) => c.json({ status: 'ok' }))

// API catalog for automated API discovery (RFC 9727)
app.get('/.well-known/api-catalog', (c) => {
  setApiCatalogHeaders(c)
  return c.body(JSON.stringify(buildApiCatalog(getRequestOrigin(c))), 200)
})

app.on('HEAD', '/.well-known/api-catalog', (c) => {
  setApiCatalogHeaders(c)
  return c.body(null, 200)
})

// MCP server for AI assistants: stateless Streamable HTTP.
// /mcp serves the 5 public catalog/math tools without authentication (and unlocks personal tools if Bearer is sent).
// /my/mcp requires Bearer authentication (OAuth 2.1 or PAT), answering 401 with RFC 9728 resource_metadata when missing.
const mcpRateLimiter = createRateLimiter(MCP_RATE_LIMIT)

const handleMcpEndpoint = (c: Context, requireAuth: boolean) => {
  const socketAddress = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket
    ?.remoteAddress
  const headers = c.req.raw.headers
  const retryAfter = mcpRateLimiter.take(clientKey(headers, socketAddress))
  const address = clientAddress(headers, socketAddress)
  const via = sanitizeVia(c.req.query('via'))
  const origin = getRequestOrigin(c)
  const wwwAuthenticateBase = `Bearer resource_metadata="${origin}${OAUTH_PROTECTED_RESOURCE_MY_MCP_PATH}"`
  const wwwAuthenticateInvalid = `${wwwAuthenticateBase}, error="invalid_token"`

  return runApp(
    Effect.gen(function* () {
      const usage = yield* McpUsage
      const analytics = yield* McpAnalyticsService
      if (retryAfter > 0) {
        const telemetry = rateLimitedTelemetry(headers)
        c.get('log')?.set(telemetry.event)
        c.get('log')?.set(mcpLogFields({ headers, clientAddress: address, via }))
        yield* usage.record(telemetry)
        return rateLimited(retryAfter)
      }
      let personal: PersonalMcpContext | undefined
      const hasAuthHeader = headers.has('authorization')
      const shouldAuthenticate = requireAuth || (c.req.method === 'POST' && hasAuthHeader)
      if (shouldAuthenticate) {
        const bearer = hasAuthHeader ? parseBearerToken(headers.get('authorization')) : null
        if (!bearer) {
          const wwwAuthenticate = requireAuth
            ? hasAuthHeader
              ? wwwAuthenticateInvalid
              : wwwAuthenticateBase
            : 'Bearer realm="dxrating", error="invalid_token"'
          return jsonRpcError(
            401,
            -32000,
            hasAuthHeader ? 'Invalid Authorization header. Expected Bearer token.' : 'Authentication required.',
            { 'WWW-Authenticate': wwwAuthenticate },
          )
        }
        const authOutcome = yield* authenticateAgentBearer(bearer, 'mcp').pipe(
          Effect.map((agent) => ({ ok: true as const, agent })),
          Effect.catchTag('AgentAuthError', (error: AgentAuthError) => Effect.succeed({ ok: false as const, error })),
        )
        if (!authOutcome.ok) {
          const authError = authOutcome.error
          if (authError.code === 'cloud_save_disabled') {
            return jsonRpcError(403, -32000, authError.message)
          }
          return jsonRpcError(401, -32000, authError.message, {
            'WWW-Authenticate': requireAuth ? wwwAuthenticateInvalid : 'Bearer realm="dxrating", error="invalid_token"',
          })
        }
        const agent: AuthenticatedAgent = authOutcome.agent
        personal = {
          agent,
          run: (effect) => runApp(effect, { signal: c.req.raw.signal }),
        }
      }
      // Before the first catalog is loaded the server still answers, and its
      // tools say that the data is loading.
      const catalog = yield* Effect.flatMap(McpCatalogSource, (source) => source.current).pipe(
        Effect.orElseSucceed(() => undefined),
      )
      const { response, telemetry, requestBody, responseBody } = yield* Effect.tryPromise({
        try: () => observeMcpRequest(c.req.raw, (request) => handleMcpRequest(request, catalog, personal)),
        catch: (cause) => new HttpAdapterError({ operation: 'Handle MCP request', cause }),
      })
      c.get('log')?.set(
        mcpLogFields({
          headers,
          clientAddress: address,
          via,
          requestBody,
          omitToolArguments: personal !== undefined,
        }),
      )
      if (telemetry) {
        c.get('log')?.set(telemetry.event)
        yield* usage.record(telemetry)
        reportMcpInternalError(telemetry, address, via)
        // queued only: the response never waits for PostHog
        analytics.capture(
          {
            headers,
            clientAddress: address,
            via,
            durationMs: telemetry.durationMs,
            status: response.status,
            authenticated: personal !== undefined,
            deployment: config.nodeEnv,
          },
          requestBody,
          responseBody,
        )
      }
      return response
    }),
    { signal: c.req.raw.signal },
  )
}

app.on(['GET', 'POST', 'DELETE'], MCP_PATH, (c) => handleMcpEndpoint(c, false))
app.on(['GET', 'POST', 'DELETE'], MY_MCP_PATH, (c) => handleMcpEndpoint(c, true))

// The MCP Server Card, which clients and directories fetch before connecting
app.on(['GET', 'HEAD'], MCP_SERVER_CARD_PATH, (c) => serverCardResponse(c.req.method))

// OAuth 2.1 Discovery (RFC 9728 Protected Resource Metadata & RFC 8414 Authorization Server Metadata)
const oauthMetadataResponse = (c: Context, payload: unknown) => {
  c.header('Content-Type', 'application/json')
  c.header('Cache-Control', 'public, max-age=300')
  c.header('Vary', 'Host, X-Forwarded-Host, X-Forwarded-Proto')
  return c.req.method === 'HEAD' ? c.body(null, 200) : c.body(JSON.stringify(payload), 200)
}

app.on(['GET', 'HEAD'], [OAUTH_PROTECTED_RESOURCE_PATH, OAUTH_PROTECTED_RESOURCE_MY_MCP_PATH], (c) =>
  oauthMetadataResponse(c, buildProtectedResourceMetadata(getRequestOrigin(c))),
)

app.on(['GET', 'HEAD'], OAUTH_AUTH_SERVER_METADATA_PATH, (c) =>
  oauthMetadataResponse(c, buildAuthorizationServerMetadata(getRequestOrigin(c), config.frontendUrl)),
)

const OAUTH_NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
  Pragma: 'no-cache',
} as const

const oauthJsonResponse = (
  payload: unknown,
  status: 200 | 201 | 400 | 401 | 413 | 429 | 500,
  extra: Record<string, string> = {},
) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...OAUTH_NO_STORE_HEADERS,
      ...extra,
    },
  })

const oauthErrorResponse = (error: OAuthProtocolError) =>
  oauthJsonResponse({ error: error.error, error_description: error.errorDescription }, error.status)

const readOAuthParams = (request: Request, errorDescription: string) =>
  Effect.gen(function* () {
    const parsed = yield* Effect.tryPromise({
      try: () => parseOAuthRequestParams(request),
      catch: (cause) =>
        cause instanceof OAuthProtocolError
          ? cause
          : new OAuthProtocolError({
              error: 'invalid_request',
              errorDescription,
              status: 400,
            }),
    })
    if (!parsed) {
      return yield* Effect.fail(
        new OAuthProtocolError({
          error: 'invalid_request',
          errorDescription,
          status: 400,
        }),
      )
    }
    return parsed
  })

const parseOAuthRequestParams = async (request: Request): Promise<Record<string, unknown> | null> => {
  const contentType = (request.headers.get('content-type') ?? '').toLowerCase()
  const rawText = await request.text()
  if (!rawText) return {}
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const searchParams = new URLSearchParams(rawText)
    if (searchParams.getAll('resource').length > 1) {
      throw new OAuthProtocolError({
        error: 'invalid_target',
        errorDescription: 'Multiple resource parameters are not supported.',
        status: 400,
      })
    }
    return Object.fromEntries(searchParams.entries())
  }
  try {
    const parsed: unknown = JSON.parse(rawText)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>
      if ('resource' in record && record.resource !== undefined && typeof record.resource !== 'string') {
        throw new OAuthProtocolError({
          error: 'invalid_target',
          errorDescription: 'Resource parameter must be a single string.',
          status: 400,
        })
      }
      return record
    }
    return null
  } catch (cause) {
    if (cause instanceof OAuthProtocolError) throw cause
    return null
  }
}

const pickStringParams = (raw: Record<string, unknown>): TokenEndpointParams & { token?: string } => {
  const str = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string) : undefined)
  return {
    grant_type: str('grant_type'),
    code: str('code'),
    redirect_uri: str('redirect_uri'),
    client_id: str('client_id'),
    client_secret: str('client_secret'),
    code_verifier: str('code_verifier'),
    refresh_token: str('refresh_token'),
    resource: str('resource'),
    token: str('token'),
  }
}

const dcrRateLimitMiddleware = createMiddleware(async (c, next) => {
  const socketAddress = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket
    ?.remoteAddress
  const address = clientAddress(c.req.raw.headers, socketAddress)
  const retryAfter = takeDcrRateLimit(address)
  if (retryAfter > 0) {
    return oauthJsonResponse(
      {
        error: 'too_many_requests',
        error_description: `Too many client registrations. Retry in ${retryAfter} seconds.`,
      },
      429,
      { 'Retry-After': String(retryAfter) },
    )
  }
  return next()
})

// Dynamic Client Registration (RFC 7591)
app.post(OAUTH_REGISTER_PATH, dcrRateLimitMiddleware, oauthBodyLimit, (c) => {
  const socketAddress = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket
    ?.remoteAddress
  const address = clientAddress(c.req.raw.headers, socketAddress)
  return runApp(
    Effect.gen(function* () {
      const body = yield* Effect.tryPromise({
        try: () => c.req.raw.json() as Promise<unknown>,
        catch: () =>
          new OAuthProtocolError({
            error: 'invalid_client_metadata',
            errorDescription: 'Malformed JSON body.',
            status: 400,
          }),
      })
      const database = yield* Database
      const registered = yield* registerDcrClient(database, body, address, { rateLimitChecked: true })
      return oauthJsonResponse(registered, 201)
    }).pipe(
      Effect.catchTag('OAuthProtocolError', (error) => Effect.succeed(oauthErrorResponse(error))),
      Effect.catchTag('OAuthRateLimitedError', (error) =>
        Effect.succeed(
          oauthJsonResponse(
            {
              error: 'too_many_requests',
              error_description: `Too many client registrations. Retry in ${error.retryAfterSeconds} seconds.`,
            },
            429,
            { 'Retry-After': String(error.retryAfterSeconds) },
          ),
        ),
      ),
    ),
    { signal: c.req.raw.signal },
  )
})

// OAuth 2.1 Token Endpoint (authorization_code with PKCE S256 & rotating refresh_token)
app.post(OAUTH_TOKEN_PATH, oauthBodyLimit, (c) => {
  const origin = getRequestOrigin(c)
  return runApp(
    Effect.gen(function* () {
      const parsed = yield* readOAuthParams(c.req.raw, 'Malformed token request body.')
      const database = yield* Database
      const featureFlags = yield* FeatureFlags
      const tokenResponse = yield* exchangeToken(database, featureFlags, pickStringParams(parsed), [origin])
      return oauthJsonResponse(tokenResponse, 200)
    }).pipe(Effect.catchTag('OAuthProtocolError', (error) => Effect.succeed(oauthErrorResponse(error)))),
    { signal: c.req.raw.signal },
  )
})

// OAuth 2.1 Token Revocation Endpoint (RFC 7009)
app.post(OAUTH_REVOKE_PATH, oauthBodyLimit, (c) =>
  runApp(
    Effect.gen(function* () {
      const parsed = yield* readOAuthParams(c.req.raw, 'Malformed revocation request body.')
      const database = yield* Database
      yield* revokeToken(database, pickStringParams(parsed))
      return new Response(null, { status: 200, headers: OAUTH_NO_STORE_HEADERS })
    }).pipe(Effect.catchTag('OAuthProtocolError', (error) => Effect.succeed(oauthErrorResponse(error)))),
    { signal: c.req.raw.signal },
  ),
)

// Build provenance endpoint
app.get('/version', (c) =>
  runApp(
    Effect.map(getBuildInfo, (info) => c.json(info)),
    { signal: c.req.raw.signal },
  ),
)

// BetterAuth
app.on(['POST', 'GET'], '/api/auth/**', (c) => {
  return runApp(
    Effect.flatMap(Authentication, (auth) => auth.handle(c.req.raw)),
    { signal: c.req.raw.signal },
  )
})

// Middleware: validate auth params for fetch-net-records
const authParamsSchema = z.object({
  id: z.string().min(1),
  password: z.string().min(1),
  region: z.enum(['jp', 'intl']),
})

const verifyParams = createMiddleware((c, next) =>
  runApp(
    Effect.gen(function* () {
      // A body that is not JSON is a plain 400, its parse error dropped: V8's SyntaxError quotes the text around the
      // bad token, which can be the SEGA ID or password (design §7.2)
      const body = yield* Effect.tryPromise({
        try: () => c.req.json<unknown>(),
        catch: () => null,
      }).pipe(Effect.orElseSucceed(() => undefined))
      const fields = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
      const region = c.req.param('region') ?? fields.region

      const result = authParamsSchema.safeParse({ id: fields.id, password: fields.password, region })
      if (!result.success) {
        return c.json({ error: 'Invalid parameters', details: result.error.issues }, 400)
      }

      c.set('authParams', { id: result.data.id, password: result.data.password })
      c.set('region', result.data.region)
      // Filtered from telemetry while the handler runs, whatever the body's framing (design §7.2): the middleware's
      // read-ahead only sees small bodies with a Content-Length. Streaming handlers hold their own.
      const releaseCredentials = holdCredentials([result.data.id, result.data.password])
      return yield* Effect.tryPromise({
        try: next,
        catch: (cause) => new HttpAdapterError({ operation: 'Run NET handler', cause }),
      }).pipe(Effect.ensuring(Effect.sync(releaseCredentials)))
    }),
    { signal: c.req.raw.signal },
  ),
)

// Sentry tunnel — accepts raw envelope body, proxies as-is
const SENTRY_ALLOWED_DSN_TARGETS = new Set([
  'o4506648698683392.ingest.sentry.io/4506648709627904',
  'o4506648698683392.ingest.us.sentry.io/4511398317064192',
])
const MAX_TUNNEL_BODY_SIZE = 20 * 1024 * 1024 // 20 MB

app.post('/api/v1/monitoring/tunnel', (c) =>
  runApp(
    Effect.gen(function* () {
      const contentLength = Number(c.req.header('content-length') ?? 0)
      if (contentLength > MAX_TUNNEL_BODY_SIZE) return c.json({ error: 'Payload too large' }, 413)
      const envelope = yield* Effect.tryPromise({
        try: () => c.req.text(),
        catch: (cause) => new HttpAdapterError({ operation: 'Read Sentry envelope', cause }),
      })
      if (Buffer.byteLength(envelope) > MAX_TUNNEL_BODY_SIZE) return c.json({ error: 'Payload too large' }, 413)
      const parsed = yield* Effect.try(() => {
        const header = JSON.parse(envelope.split('\n')[0])
        return new URL(header.dsn)
      }).pipe(Effect.option)
      if (Option.isNone(parsed)) return c.body(null, 200)
      const dsn = parsed.value
      const projectId = dsn.pathname.replace('/', '')
      if (!SENTRY_ALLOWED_DSN_TARGETS.has(`${dsn.hostname}/${projectId}`)) {
        return c.json({ error: 'Invalid Sentry DSN' }, 400)
      }
      const http = yield* HttpClient
      yield* http
        .post(`https://${dsn.hostname}/api/${projectId}/envelope/`, {
          body: HttpBody.raw(envelope),
        })
        .pipe(
          Effect.flatMap((response) => response.text),
          Effect.catch(() => Effect.void),
        )
      return c.body(null, 200)
    }),
    { signal: c.req.raw.signal },
  ),
)

// Functions
app.post('/functions/fetch-net-records/v0', verifyParams, fetchNetRecordsV0Handler)
app.post('/functions/fetch-net-records/v1/:region', verifyParams, fetchNetRecordsV1Handler)
app.post(
  '/functions/render-oneshot/v0',
  createOneshotHandler(() =>
    runApp(
      Effect.flatMap(McpCatalogSource, (source) => source.current).pipe(
        Effect.map((catalog) => ({ revision: catalog.catalogRunId, document: catalog.document as SongCatalogSource })),
      ),
    ),
  ),
)

// LXNS OAuth callback (direct Hono route — must be before oRPC catch-all since it redirects)
app.get('/api/v1/io/import/lxns/oauth_callback', (c) =>
  runApp(
    Effect.gen(function* () {
      const code = c.req.query('code')
      const state = c.req.query('state')
      const error = c.req.query('error')
      const config = yield* AppConfig
      const frontendCallback = `${config.frontendUrl}/io/import/lxns/oauth_callback`
      if (error || !code || !state) {
        return c.redirect(`${frontendCallback}?status=error&error=${encodeURIComponent(error || 'missing_params')}`)
      }
      // Completing needs the session of the user who started the authorization, which this redirect from LXNS may
      // not carry (the iOS app signs in with its own cookie store). The web page or the app calls lxns.complete.
      return c.redirect(`${frontendCallback}?${new URLSearchParams({ code, state }).toString()}`)
    }),
    { signal: c.req.raw.signal },
  ),
)

// maishift OAuth callback (direct Hono route — must be before oRPC catch-all since it redirects)
app.get('/api/v1/io/import/maishift/oauth_callback', (c) =>
  runApp(
    Effect.gen(function* () {
      const code = c.req.query('code')
      const state = c.req.query('state')
      const error = c.req.query('error')
      const config = yield* AppConfig
      const frontendCallback = `${config.frontendUrl}/io/import/maishift/oauth_callback`
      if (error || !code || !state) {
        return c.redirect(`${frontendCallback}?status=error&error=${encodeURIComponent(error || 'missing_params')}`)
      }
      return c.redirect(`${frontendCallback}?${new URLSearchParams({ code, state }).toString()}`)
    }),
    { signal: c.req.raw.signal },
  ),
)

// Diving-Fish OAuth callback (direct Hono route — must be before oRPC catch-all since it redirects)
app.get('/api/v1/io/import/diving-fish/oauth_callback', (c) =>
  runApp(
    Effect.gen(function* () {
      const code = c.req.query('code')
      const state = c.req.query('state')
      const error = c.req.query('error')
      const config = yield* AppConfig
      const frontendCallback = `${config.frontendUrl}/io/import/diving-fish/oauth_callback`
      if (error || !code || !state) {
        return c.redirect(`${frontendCallback}?status=error&error=${encodeURIComponent(error || 'missing_params')}`)
      }
      return c.redirect(`${frontendCallback}?${new URLSearchParams({ code, state }).toString()}`)
    }),
    { signal: c.req.raw.signal },
  ),
)

// Kamaitachi OAuth callback (direct Hono route — reads Tachi's `context` query param or `state`)
app.get('/api/v1/io/import/kamaitachi/oauth_callback', (c) =>
  runApp(
    Effect.gen(function* () {
      const code = c.req.query('code')
      const state = c.req.query('context') ?? c.req.query('state')
      const error = c.req.query('error')
      const config = yield* AppConfig
      const frontendCallback = `${config.frontendUrl}/io/import/kamaitachi/oauth_callback`
      if (error || !code || !state) {
        return c.redirect(`${frontendCallback}?status=error&error=${encodeURIComponent(error || 'missing_params')}`)
      }
      return c.redirect(`${frontendCallback}?${new URLSearchParams({ code, state }).toString()}`)
    }),
    { signal: c.req.raw.signal },
  ),
)

const superviseApi: NonNullable<ApiContext['effect/wrap']> = (effect, { path }) =>
  superviseApp(effect.pipe(Effect.withSpan(`api.${path.join('.')}`)))

// oRPC OpenAPI handler
const openAPIHandler = new OpenAPIHandler(appRouter, {
  // Existing browser and mobile clients consume the v1 status field.
  customErrorResponseBodyEncoder: (error) => ({
    ...error.toJSON(),
    status: COMMON_ERROR_STATUS_MAP[error.code as keyof typeof COMMON_ERROR_STATUS_MAP] ?? 500,
  }),
  plugins: [new RequestHeadersHandlerPlugin<ApiContext>(), new ResponseHeadersHandlerPlugin<ApiContext>()],
  clientInterceptors: [onError((error, { path, signal }) => reportProcedureError(error, { path, signal }))],
})

// oRPC OpenAPI generator for spec
const openAPIGenerator = new OpenAPIGenerator({
  converters: [new ZodToJsonSchemaConverter()],
})

app.get('/robots.txt', (c) => c.text('User-agent: *\\nDisallow: /'))

export const dxdataStore = createPostgresDxdataEffects((text, values) =>
  Effect.flatMap(Database, (database) => database.raw('Read published catalog', text, values)),
)
const reportCatalogError = (error: unknown, c: Context<EvlogVariables>) => {
  const log = c.get('log')
  const requestId = (log?.getContext() as Record<string, unknown>)?.requestId as string | undefined
  log?.error(error instanceof Error ? error : new Error(String(error)))
  reportFailure(error, { signal: c.req.raw.signal, tags: { requestId } })
}
const dxdataHandler = createDxdataEffect(dxdataStore, reportCatalogError)
// v2 (gekichumai/meta#43): the same publication, transformed once per published body
const dxdataV2Handler = createDxdataEffect(
  createDxdataV2Store(dxdataStore),
  reportCatalogError,
  compressCatalogBody,
  DXDATA_V2_CACHE_TAG,
)

// The producer atomically advances the production publication pointer. Read
// its small metadata row first so HEAD and conditional requests never fetch
// the potentially large snapshot body.
app.on(['GET', 'HEAD'], DXDATA_PATH, (c) => runApp(dxdataHandler(c), { signal: c.req.raw.signal }))
app.on(['GET', 'HEAD'], DXDATA_V2_PATH, (c) => runApp(dxdataV2Handler(c), { signal: c.req.raw.signal }))

// The v2 community overlay, built from the public v1 tag and alias routes themselves, so it follows their rules
const communityOverlayHandler = createCommunityOverlayHandler(
  readListsThrough((path) => app.request(path, { headers: { [API_CLIENT_HEADER]: 'dxrating-v2-community' } })),
  reportCatalogError,
)
app.on(['GET', 'HEAD'], DXDATA_V2_COMMUNITY_PATH, (c) =>
  runApp(communityOverlayHandler(c), { signal: c.req.raw.signal }),
)

const arcadeVenuesCacheHeaders = createMiddleware((c, next) =>
  runApp(
    Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: next,
        catch: (cause) => new HttpAdapterError({ operation: 'Run arcade handler', cause }),
      })
      if (c.res.status !== 200) return

      const database = yield* Database
      const result = yield* database.raw<{ last_modified: Date | null }>(
        'Read arcade modification date',
        `
    SELECT max(last_modified) AS last_modified
    FROM (
      SELECT max(updated_at) AS last_modified FROM arcade.venues
      UNION ALL
      SELECT max(updated_at) AS last_modified FROM arcade.installations
      UNION ALL
      SELECT max(created_at) AS last_modified FROM arcade.installation_identities
      UNION ALL
      SELECT max(updated_at) AS last_modified FROM arcade.games
      UNION ALL
      SELECT max(updated_at) AS last_modified FROM arcade.chains
    ) AS catalog_timestamps
  `,
      )
      const lastModified = result.rows[0]?.last_modified
      if (lastModified) c.header('Last-Modified', lastModified.toUTCString())

      c.header('Cache-Control', ARCADE_VENUES_BROWSER_CACHE_CONTROL)
      c.header('CDN-Cache-Control', ARCADE_VENUES_CDN_CACHE_CONTROL)
      c.header('Cloudflare-CDN-Cache-Control', ARCADE_VENUES_CDN_CACHE_CONTROL)
      c.header('Cache-Tag', 'arcade-venues')
    }),
    { signal: c.req.raw.signal },
  ),
)

const stripWeakEtag = (value: string) => value.trim().replace(/^W\//, '')

const arcadeVenuesEtag = createMiddleware((c, next) =>
  runApp(
    Effect.gen(function* () {
      const ifNoneMatch = c.req.header('If-None-Match')
      yield* Effect.tryPromise({
        try: next,
        catch: (cause) => new HttpAdapterError({ operation: 'Run arcade cache middleware', cause }),
      })

      // Validation errors and server errors are not stable catalog
      // representations and must never turn into conditional 304 responses.
      if (c.res.status !== 200) {
        c.res.headers.delete('ETag')
        return
      }

      const response = c.res
      const body = yield* Effect.tryPromise({
        try: () => response.clone().arrayBuffer(),
        catch: (cause) => new HttpAdapterError({ operation: 'Read arcade response', cause }),
      })
      const digest = yield* Effect.tryPromise({
        try: () => crypto.subtle.digest('SHA-256', body),
        catch: (cause) => new HttpAdapterError({ operation: 'Hash arcade response', cause }),
      })
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
      const responseEtag = `"${hash}"`
      const matches =
        ifNoneMatch?.trim() === '*' ||
        ifNoneMatch?.split(',').some((candidate) => stripWeakEtag(candidate) === stripWeakEtag(responseEtag)) === true

      if (!matches) {
        c.res.headers.set('ETag', responseEtag)
        return
      }

      const headers = new Headers()
      for (const name of ARCADE_VENUES_RETAINED_304_HEADERS) {
        const value = response.headers.get(name)
        if (value !== null) headers.set(name, value)
      }
      headers.set('ETag', responseEtag)
      c.res = new Response(null, { status: 304, statusText: 'Not Modified', headers })
    }),
    { signal: c.req.raw.signal },
  ),
)

// This exact public route bypasses Better Auth's session lookup. Filtered
// compatibility requests still receive validators, while the CDN Cache Rule
// only marks the canonical query-less catalog eligible for edge storage.
const reportApiError = (c: Context, error: unknown) => {
  if (isExpectedRequestEnd(error)) return expectedRequestEnd(c, error as Error)
  const log = c.get('log')
  const requestId = (log?.getContext() as Record<string, unknown>)?.requestId as string | undefined
  log?.error(error instanceof Error ? error : new Error(String(error)))
  reportFailure(error, { signal: c.req.raw.signal, tags: { requestId } })
  return c.json({ error: 'Internal server error', requestId }, 500)
}

app.get(ARCADE_VENUES_PATH, arcadeVenuesEtag, arcadeVenuesCacheHeaders, (c) =>
  runApp(
    Effect.gen(function* () {
      const effectContext = yield* appRuntime.contextEffect
      return yield* Effect.tryPromise({
        try: () =>
          openAPIHandler.handle(c.req.method === 'HEAD' ? new Request(c.req.raw, { method: 'GET' }) : c.req.raw, {
            prefix: '/api/v1',
            context: { 'effect/context': effectContext, 'effect/wrap': superviseApi, signal: c.req.raw.signal },
          }),
        catch: (cause) => new HttpAdapterError({ operation: 'Handle public arcade API', cause }),
      })
    }).pipe(
      Effect.flatMap(({ response }) =>
        response ? Effect.succeed(response) : Effect.promise(() => Promise.resolve(c.notFound())),
      ),
      Effect.catch((error) => Effect.sync(() => reportApiError(c, error.cause))),
    ),
    { signal: c.req.raw.signal },
  ),
)

// The tag and alias lists are the same for every viewer, and bots poll them; an ETag lets a poller revalidate with
// If-None-Match and get a 304 instead of the whole list. The API stability policy asks clients to do so. The edge
// keeps them as well (see PUBLIC_LIST_CDN_CACHE_CONTROL), so the 304 keeps the headers it needs to renew its copy.
const publicListEtag = etag({ retainedHeaders: PUBLIC_LIST_RETAINED_304_HEADERS })
const publicListCacheHeaders = createMiddleware(async (c, next) => {
  await next()
  if (c.res.status !== 200) return
  c.header('Cache-Control', PUBLIC_LIST_BROWSER_CACHE_CONTROL)
  c.header('CDN-Cache-Control', PUBLIC_LIST_CDN_CACHE_CONTROL)
  c.header('Cloudflare-CDN-Cache-Control', PUBLIC_LIST_CDN_CACHE_CONTROL)
  c.header('Cache-Tag', PUBLIC_LIST_CACHE_TAGS[c.req.path] ?? 'aliases')
})
for (const path of CORS_GROUP_PATHS.publicList) {
  app.on(['GET', 'HEAD'], path, publicListEtag, publicListCacheHeaders)
}

// Comment and /me responses depend on the signed-in viewer and must never enter a shared cache.
const viewerPrivateCacheHeaders = createMiddleware((c, next) =>
  runApp(
    Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: next,
        catch: (cause) => new HttpAdapterError({ operation: 'Run viewer-dependent handler', cause }),
      })
      c.header('Cache-Control', 'private, no-store')
      c.header('CDN-Cache-Control', 'no-store')
      c.header('Cloudflare-CDN-Cache-Control', 'no-store')
      c.header('Vary', 'Cookie, Authorization, Origin')
    }),
    { signal: c.req.raw.signal },
  ),
)
for (const path of [
  '/api/v1/comments',
  '/api/v1/me',
  '/api/v1/me/*',
  '/api/v1/saves',
  '/api/v1/saves/*',
  '/api/v1/imports/*',
]) {
  app.use(path, viewerPrivateCacheHeaders)
}

// Cloud save request bodies (design §11.4): 2 MB for whole-save uploads, 1 MB for everything else.
for (const path of ['/api/v1/saves', '/api/v1/saves/*', '/api/v1/imports/*', '/api/v1/me/*']) {
  app.use(path, (c, next) =>
    (isLargeCloudSaveUpload(c.req.path) ? largeCloudSaveBodyLimit : cloudSaveBodyLimit)(c, next),
  )
}

// The cloud save export streams (§11.3): it is answered here, ahead of the oRPC handler, with the same session,
// feature flag, account binding and rate limit rules as the `cloudSave.export` procedure.
// Both spellings: the oRPC router would also match `/me/export/`, and only this route streams.
/** The `Retry-After` of an export refused because every export slot is taken */
const EXPORT_BUSY_RETRY_AFTER_SECONDS = 5
const streamExport = (c: Context) =>
  runApp(
    Effect.gen(function* () {
      const auth = yield* Authentication
      const session = yield* auth.session(c.req.raw.headers)
      if (!session?.user) return orpcErrorResponse(new ORPCError('UNAUTHORIZED'))
      const featureFlags = yield* FeatureFlags
      if (!(yield* featureFlags.isEnabled('cloud_save', session.user.id))) {
        return orpcErrorResponse(new ORPCError('NOT_FOUND'))
      }
      // `requireExpectedUser` of a read (§10): a header that names another account is refused, none still reads
      const expected = c.req.header(CLOUD_SAVE_EXPECTED_USER_HEADER) ?? null
      const accountFailure = expectedUserFailure(expected, session.user.id, false)
      if (accountFailure) return orpcErrorResponse(accountFailure)
      // HEAD (which Hono answers through this GET handler, dropping the body unread) starts no export: the headers
      // describe a download made now, and no transaction, slot or daily export is used
      if (c.req.method === 'HEAD') {
        return new Response(null, { status: 200, headers: exportHeaders(new Date(yield* Clock.currentTimeMillis)) })
      }
      const takenAt = Date.now()
      const retryAfterSeconds = cloudSaveRateLimits.export.take(session.user.id, 1, takenAt)
      if (retryAfterSeconds > 0) {
        return orpcErrorResponse(
          new ORPCError('TOO_MANY_REQUESTS', {
            message: `Too many requests. Retry in ${retryAfterSeconds} seconds.`,
            data: { retryAfterSeconds },
          }),
          { 'Retry-After': String(retryAfterSeconds) },
        )
      }
      // Each running export holds a pooled connection for its snapshot: beyond the slots, a busy answer that costs
      // the user nothing
      const release = tryAcquireExportSlot()
      if (!release) {
        cloudSaveRateLimits.export.refund(session.user.id, 1, takenAt)
        return orpcErrorResponse(
          new ORPCError('TOO_MANY_REQUESTS', {
            message: `Too many exports running. Retry in ${EXPORT_BUSY_RETRY_AFTER_SECONDS} seconds.`,
            data: { retryAfterSeconds: EXPORT_BUSY_RETRY_AFTER_SECONDS },
          }),
          { 'Retry-After': String(EXPORT_BUSY_RETRY_AFTER_SECONDS) },
        )
      }
      const database = yield* Database
      const exportedAt = new Date(yield* Clock.currentTimeMillis)
      const signal = c.req.raw.signal
      // The slot is the transaction's: freed when it ends, which the idle deadline bounds even if nobody reads
      const chunks = exportChunks((effect) => runApp(effect, { signal }), database, session.user.id, exportedAt, {
        onSettled: release,
      })
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const next = await chunks.next()
          if (next.done) controller.close()
          else controller.enqueue(encoder.encode(next.value))
        },
        async cancel() {
          await chunks.return(undefined)
        },
      })
      return new Response(body, { status: 200, headers: exportHeaders(exportedAt) })
    }),
    { signal: c.req.raw.signal },
  )
for (const path of ['/api/v1/me/export', '/api/v1/me/export/']) app.get(path, streamExport)

// The maimai NET server import streams progress over SSE (design §5.1, §7.1), so it is a direct route ahead of the
// oRPC handler, with the same session, flag and rate-limit rules as the cloud save procedures.
app.post(CLOUD_SAVE_NET_IMPORT_ROUTE.honoPath, netImportHandler)

// Daily chart puzzle PNG excerpts (gekichumai/meta#144): credential-free publicList CORS so Cloudflare edge can cache
// one shared PNG per (number, stage, theme) without reflecting caller Origin. Never emits song IDs or metadata.
const CHART_PUZZLE_IMAGE_CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400'
const chartPuzzleImageHandler = (c: Context<EvlogVariables>) =>
  runApp(
    Effect.gen(function* () {
      const appConfig = yield* AppConfig
      if (!appConfig.chartPuzzle.enabled) {
        return c.json({ code: 'NOT_FOUND', message: 'Chart puzzle is not enabled' }, 404, {
          'Cache-Control': 'no-store',
        })
      }

      const rawNumber = c.req.param('number') ?? ''
      const rawStage = c.req.param('stage')
      const rawTheme = c.req.param('theme')
      const parsedNumber = /^[1-9]\d*$/.test(rawNumber) ? Number(rawNumber) : Number.NaN
      if (
        !Number.isSafeInteger(parsedNumber) ||
        parsedNumber < 1 ||
        parsedNumber > 100_000 ||
        (rawStage !== 'core' && rawStage !== 'wide') ||
        (rawTheme !== 'light' && rawTheme !== 'dark')
      ) {
        return c.json({ code: 'BAD_REQUEST', message: 'Invalid chart puzzle image parameters' }, 400, {
          'Cache-Control': 'no-store',
        })
      }
      const stage: ChartPuzzleStage = rawStage
      const theme: ChartPuzzleTheme = rawTheme

      const nowMs = yield* Clock.currentTimeMillis
      if (parsedNumber > dailyPuzzleNumberAt(nowMs)) {
        return c.json({ code: 'NOT_FOUND', message: 'This puzzle has not started yet' }, 404, {
          'Cache-Control': 'no-store',
        })
      }

      const runtime = getChartPuzzleRuntime(appConfig.auth.secret, appConfig.chartPuzzle)
      const loaded = yield* Effect.tryPromise({
        try: () => runtime.loadPool(),
        catch: (cause) => new HttpAdapterError({ operation: 'Load chart puzzle pool', cause }),
      }).pipe(
        Effect.tapError((err) => Effect.sync(() => c.get('log')?.error(err))),
        Effect.option,
      )
      if (Option.isNone(loaded)) {
        return c.json({ code: 'SERVICE_UNAVAILABLE', message: 'The chart puzzle pool is unavailable' }, 503, {
          'Cache-Control': 'no-store',
        })
      }

      const catalogSource = yield* McpCatalogSource
      const catalog = yield* catalogSource.current.pipe(Effect.option)
      if (Option.isNone(catalog)) {
        return c.json({ code: 'SERVICE_UNAVAILABLE', message: 'The song catalog is still loading' }, 503, {
          'Cache-Control': 'no-store',
        })
      }

      const rendered = yield* Effect.tryPromise({
        try: () =>
          runtime.puzzle.renderImage(
            {
              catalogRunId: catalog.value.catalogRunId,
              songs: catalog.value.document.songs as unknown as Song[],
              getSong: (songId) => catalog.value.songsById.get(songId)?.song as Song | undefined,
            },
            loaded.value.pool,
            loaded.value.poolHash,
            { number: parsedNumber, stage, theme },
            nowMs,
          ),
        catch: (cause) => new HttpAdapterError({ operation: 'Render chart puzzle image', cause }),
      }).pipe(
        Effect.tapError((err) => Effect.sync(() => c.get('log')?.error(err))),
        Effect.option,
      )

      if (Option.isNone(rendered)) {
        return c.json({ code: 'SERVICE_UNAVAILABLE', message: 'Failed to render chart puzzle image' }, 503, {
          'Cache-Control': 'no-store',
        })
      }

      switch (rendered.value.kind) {
        case 'not-open':
          return c.json({ code: 'NOT_FOUND', message: 'This puzzle has not started yet' }, 404, {
            'Cache-Control': 'no-store',
          })
        case 'no-answer':
          return c.json({ code: 'SERVICE_UNAVAILABLE', message: 'This puzzle has no answer' }, 503, {
            'Cache-Control': 'no-store',
          })
        case 'ok': {
          const { png, etag: imageEtag } = rendered.value.image
          if (ifNoneMatchMatches(c.req.header('If-None-Match'), imageEtag)) {
            return new Response(null, {
              status: 304,
              headers: {
                ETag: imageEtag,
                'Cache-Control': CHART_PUZZLE_IMAGE_CACHE_CONTROL,
                'X-Content-Type-Options': 'nosniff',
              },
            })
          }
          return new Response(c.req.method === 'HEAD' ? null : new Uint8Array(png), {
            status: 200,
            headers: {
              'Content-Type': 'image/png',
              'Content-Length': String(png.byteLength),
              ETag: imageEtag,
              'Cache-Control': CHART_PUZZLE_IMAGE_CACHE_CONTROL,
              'X-Content-Type-Options': 'nosniff',
            },
          })
        }
      }
    }),
    { signal: c.req.raw.signal },
  )

app.get(`${CHART_PUZZLE_IMAGE_PATH_PREFIX}:number/:stage/:theme`, chartPuzzleImageHandler)
app.on('HEAD', `${CHART_PUZZLE_IMAGE_PATH_PREFIX}:number/:stage/:theme`, chartPuzzleImageHandler)

const chartPuzzleNoStore: MiddlewareHandler = async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
}
app.use('/api/v1/chart-puzzle/today', chartPuzzleNoStore)
app.use('/api/v1/chart-puzzle/guess', chartPuzzleNoStore)

app.all('/api/v1/*', (c) =>
  runApp(
    Effect.gen(function* () {
      const auth = yield* Authentication
      const session = yield* auth.session(c.req.raw.headers)
      const effectContext = yield* appRuntime.contextEffect
      const { response } = yield* Effect.tryPromise({
        try: () =>
          openAPIHandler.handle(c.req.raw, {
            prefix: '/api/v1',
            context: {
              'effect/context': effectContext,
              'effect/wrap': superviseApi,
              user: session?.user,
              sessionCreatedAt: session?.session.createdAt,
              viewer: session?.user ? viewerFromSession(session.user) : undefined,
              signal: c.req.raw.signal,
            },
          }),
        catch: (cause) => new HttpAdapterError({ operation: 'Handle API request', cause }),
      })
      return response ?? (yield* Effect.promise(() => Promise.resolve(c.notFound())))
    }).pipe(Effect.catch((error) => Effect.sync(() => reportApiError(c, error.cause)))),
    { signal: c.req.raw.signal },
  ),
)

app.get('/spec.json', (c) =>
  runApp(
    Effect.gen(function* () {
      const spec = yield* Effect.tryPromise({
        try: () =>
          openAPIGenerator.generate(appRouter, {
            version: '3.1.1',
            base: {
              info: {
                title: 'DXRating API',
                version: '1.0.0',
              },
              servers: [{ url: '/api/v1' }],
              security: [{ bearerAuth: [] }],
              components: {
                securitySchemes: {
                  bearerAuth: {
                    type: 'http',
                    scheme: 'bearer',
                  },
                },
              },
            },
            filter: isPublicSpecProcedure,
          }),
        catch: (cause) => new HttpAdapterError({ operation: 'Generate OpenAPI specification', cause }),
      })
      return c.json(applyApiPolicyToOpenApi(addPublicApiExamplesToOpenApi(addPublishedDxdataToOpenApi(spec))))
    }),
    { signal: c.req.raw.signal },
  ),
)

// Serve Scalar API documentation
app.get('/docs', (c) => {
  c.header('Content-Security-Policy', API_DOCS_CSP)
  c.header('X-Frame-Options', 'DENY')
  return c.html(API_DOCS_HTML)
})

export { app }