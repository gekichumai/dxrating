import { Clock, Data, Duration, Effect, Semaphore } from 'effect'
import { HttpBody } from 'effect/http'
import { eq, lt } from 'drizzle-orm'
import { z } from 'zod'
import { AppConfig } from '../../config'
import { Database } from '../../db/index'
import { maishiftOauthStates, maishiftOauthTokens } from '../../db/schema'
import { HttpClient } from '../http-client'
import { generatePkcePair } from '../upstream-oauth/pkce'
import {
  consumeOAuthState,
  createOAuthState,
  getValidAccessTokenWithRotation,
  revokeTokenBestEffort,
  UpstreamOAuthError,
  type RefreshedOAuthTokens,
  type UpstreamOAuthStateStore,
  type UpstreamOAuthTokenStore,
} from '../upstream-oauth/connection'

export {
  UpstreamOAuthStateInvalid as MaishiftStateInvalid,
  UpstreamOAuthStateMismatch as MaishiftStateMismatch,
} from '../upstream-oauth/connection'

export const MAISHIFT_ORIGIN = 'https://maimai.shiftpsh.com'
const MAISHIFT_SCOPE = 'records offline.access'
const MAISHIFT_HTTP_TIMEOUT: Duration.Input = '30 seconds'
const SONGS_CACHE_TTL_MS = 6 * 60 * 60 * 1000
const DEFAULT_EXPIRES_IN_SECONDS = 3600

export type MaishiftRegion = 'jp' | 'intl'

export type MaishiftErrorReason =
  | 'not_configured'
  | 'not_connected'
  | 'connection_expired'
  | 'not_public'
  | 'not_found'
  | 'invalid_handle'
  | 'rate_limited'
  | 'invalid_response'
  | 'upstream_error'

export class MaishiftError extends Data.TaggedError('MaishiftError')<{
  readonly message: string
  readonly reason?: MaishiftErrorReason
  readonly status?: number
  readonly retryAfter?: number
  readonly cause?: unknown
}> {}

const MaishiftTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  expires_in: z.number().nullable().optional(),
  refresh_token: z.string().nullable().optional(),
  scope: z.string().nullable().optional(),
})

const MaishiftRecordResponseSchema = z.object({
  chartId: z.number(),
  title: z.string(),
  type: z.string(),
  difficulty: z.string(),
  level: z.string(),
  internalLevel: z.number(),
  achievement: z.number(),
  combo: z.string(),
  sync: z.string(),
  dxScore: z.number().optional(),
  dxScoreMax: z.number().optional(),
})

const MaishiftRecordsResponseSchema = z.object({
  handle: z.string().nullable().optional(),
  region: z.string(),
  syncedAt: z.string(),
  records: z.array(MaishiftRecordResponseSchema),
  best: z.object({
    new: z.array(z.number()),
    old: z.array(z.number()),
  }),
})

const MaishiftSongResponseSchema = z.object({
  id: z.number().optional(),
  title: z.string(),
  artist: z.string().nullable().optional(),
  type: z.string(),
  charts: z.array(z.object({ id: z.number() })),
})

const MaishiftSongsResponseSchema = z.object({
  region: z.string().optional(),
  songs: z.array(MaishiftSongResponseSchema),
})

const OAuthErrorBodySchema = z.object({
  error: z.string(),
  error_description: z.string().nullable().optional(),
})

const ApiErrorBodySchema = z.object({
  error: z.object({
    code: z.string().optional(),
    message: z.string().optional(),
  }),
})

export type MaishiftRecord = z.infer<typeof MaishiftRecordResponseSchema>
export type MaishiftSong = z.infer<typeof MaishiftSongResponseSchema>
export type MaishiftRecordsPayload = {
  readonly handle: string | null
  readonly region: string
  readonly syncedAt: string
  readonly records: ReadonlyArray<MaishiftRecord>
  readonly best: { readonly new: ReadonlyArray<number>; readonly old: ReadonlyArray<number> }
  readonly songs: ReadonlyArray<MaishiftSong>
}

export type MaishiftConnectionStatus = {
  readonly connected: boolean
  readonly handle: string | null
  readonly configured: boolean
  readonly oauthConfigured: boolean
}

const maishiftStateStore: UpstreamOAuthStateStore<typeof maishiftOauthStates.$inferSelect> = {
  deleteExpired: (database, cutoff) =>
    database.query('Delete expired maishift OAuth states', (db) =>
      db.delete(maishiftOauthStates).where(lt(maishiftOauthStates.created_at, cutoff)),
    ),
  consumeByState: (database, state) =>
    database
      .query('Consume maishift OAuth state', (db) =>
        db.delete(maishiftOauthStates).where(eq(maishiftOauthStates.state, state)).returning(),
      )
      .pipe(Effect.map((rows) => rows[0])),
}

const maishiftTokenStore: UpstreamOAuthTokenStore<typeof maishiftOauthTokens.$inferSelect> = {
  findByUserId: (database, userId) =>
    database
      .query('Find maishift OAuth token', (db) =>
        db.select().from(maishiftOauthTokens).where(eq(maishiftOauthTokens.user_id, userId)).limit(1),
      )
      .pipe(Effect.map((rows) => rows[0])),
  lockByUserId: (database, userId) =>
    database
      .query('Lock maishift OAuth token FOR UPDATE', (db) =>
        db.select().from(maishiftOauthTokens).where(eq(maishiftOauthTokens.user_id, userId)).for('update').limit(1),
      )
      .pipe(Effect.map((rows) => rows[0])),
  updateTokens: (database, userId, tokens) =>
    database.query('Update maishift OAuth token', (db) =>
      db.update(maishiftOauthTokens).set(tokens).where(eq(maishiftOauthTokens.user_id, userId)),
    ),
  deleteByUserId: (database, userId) =>
    database.query('Delete maishift OAuth token', (db) =>
      db.delete(maishiftOauthTokens).where(eq(maishiftOauthTokens.user_id, userId)),
    ),
}

const songsFetchLocks: Record<MaishiftRegion, Semaphore.Semaphore> = {
  jp: Semaphore.makeUnsafe(1),
  intl: Semaphore.makeUnsafe(1),
}
const songsCache = new Map<string, { fetchedAt: number; songs: ReadonlyArray<MaishiftSong> }>()

/** Trims whitespace and a leading `@`; handles are 1-32 characters without `/` or internal whitespace. */
export function normalizeMaishiftHandle(raw: string): string | null {
  let handle = raw.trim()
  if (handle.startsWith('@')) {
    handle = handle.slice(1).trim()
  }
  if (handle.length < 1 || handle.length > 32 || handle.includes('/') || /\s/.test(handle)) {
    return null
  }
  return handle
}

function getCallbackUrl(config: typeof AppConfig.Service): string {
  return `${config.auth.url}/api/v1/io/import/maishift/oauth_callback`
}

function requireApiKey(config: typeof AppConfig.Service): Effect.Effect<string, MaishiftError> {
  if (!config.maishift.apiKey) {
    return Effect.fail(
      new MaishiftError({
        message: 'maishift integration is not configured on this server',
        reason: 'not_configured',
      }),
    )
  }
  return Effect.succeed(config.maishift.apiKey)
}

function requireOAuthConfig(
  config: typeof AppConfig.Service,
): Effect.Effect<{ apiKey: string; clientId: string }, MaishiftError> {
  if (!config.maishift.apiKey || !config.maishift.clientId) {
    return Effect.fail(
      new MaishiftError({
        message: 'maishift OAuth integration is not configured on this server',
        reason: 'not_configured',
      }),
    )
  }
  return Effect.succeed({ apiKey: config.maishift.apiKey, clientId: config.maishift.clientId })
}

function parseRetryAfter(headerValue: string | undefined): number | undefined {
  if (!headerValue) return undefined
  const seconds = Number.parseInt(headerValue.trim(), 10)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined
}

function parseJsonSafe(rawText: string): unknown {
  if (!rawText) return undefined
  try {
    return JSON.parse(rawText)
  } catch {
    return undefined
  }
}

function classifyApiFailure(status: number, bodyText: string, retryAfterHeader?: string): MaishiftError {
  const retryAfter = parseRetryAfter(retryAfterHeader)
  const parsed = ApiErrorBodySchema.safeParse(parseJsonSafe(bodyText))
  const code = parsed.success ? parsed.data.error.code : undefined
  const message = parsed.success ? parsed.data.error.message : undefined

  if (code === 'not_public') {
    return new MaishiftError({
      message: message || 'This maishift profile is private',
      reason: 'not_public',
      status,
    })
  }
  if (code === 'not_found' || (status === 404 && !code)) {
    return new MaishiftError({
      message: message || 'maishift profile not found',
      reason: 'not_found',
      status,
    })
  }
  if (code === 'rate_limited' || status === 429) {
    return new MaishiftError({
      message: message || 'maishift API rate limit exceeded',
      reason: 'rate_limited',
      status,
      retryAfter,
    })
  }
  if (code === 'invalid_token' || code === 'insufficient_scope' || status === 401) {
    return new MaishiftError({
      message: message || 'maishift authorization expired or was revoked. Please reconnect.',
      reason: 'connection_expired',
      status,
    })
  }
  if (code === 'missing_api_key' || code === 'invalid_api_key' || code === 'app_suspended') {
    return new MaishiftError({
      message: message || 'maishift integration is not properly configured',
      reason: 'not_configured',
      status,
    })
  }
  return new MaishiftError({
    message: message || `maishift API returned ${status}`,
    reason: 'upstream_error',
    status,
  })
}

function classifyOAuthTokenFailure(status: number, bodyText: string, retryAfterHeader?: string): UpstreamOAuthError {
  const retryAfter = parseRetryAfter(retryAfterHeader)
  const parsed = OAuthErrorBodySchema.safeParse(parseJsonSafe(bodyText))
  const code = parsed.success ? parsed.data.error : undefined
  const description = parsed.success ? parsed.data.error_description : undefined

  if (code === 'slow_down' || status === 429) {
    return new UpstreamOAuthError({
      provider: 'maishift',
      message: description || 'maishift OAuth rate limit exceeded',
      reason: 'rate_limited',
      status,
      retryAfter,
    })
  }

  const apiParsed = ApiErrorBodySchema.safeParse(parseJsonSafe(bodyText))
  const apiCode = apiParsed.success ? apiParsed.data.error.code : undefined
  if (apiCode === 'missing_api_key' || apiCode === 'invalid_api_key' || apiCode === 'app_suspended') {
    return new UpstreamOAuthError({
      provider: 'maishift',
      message: apiParsed.data?.error.message || 'maishift integration is not configured',
      reason: 'not_configured',
      status,
    })
  }

  if (status >= 400 && status < 500) {
    return new UpstreamOAuthError({
      provider: 'maishift',
      message: description || `maishift OAuth token rejected (${code ?? status})`,
      reason: 'connection_expired',
      status,
    })
  }

  return new UpstreamOAuthError({
    provider: 'maishift',
    message: description || `maishift OAuth endpoint returned ${status}`,
    reason: 'upstream_error',
    status,
  })
}

const fromUpstreamOAuthError = (error: UpstreamOAuthError): MaishiftError =>
  new MaishiftError({
    message: error.message,
    reason: error.reason ?? 'upstream_error',
    status: error.status,
    retryAfter: error.retryAfter,
    cause: error.cause,
  })

function postFormToken(
  apiKey: string,
  params: Record<string, string>,
): Effect.Effect<z.infer<typeof MaishiftTokenResponseSchema>, UpstreamOAuthError, HttpClient> {
  return Effect.gen(function* () {
    const http = yield* HttpClient
    const body = new URLSearchParams(params).toString()
    const { status, retryAfterHeader, rawText } = yield* Effect.gen(function* () {
      const response = yield* http.post(`${MAISHIFT_ORIGIN}/api/oauth/token`, {
        headers: {
          'X-API-Key': apiKey,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: HttpBody.text(body, 'application/x-www-form-urlencoded'),
      })
      const isSuccess = response.status >= 200 && response.status < 300
      const text = yield* response.text.pipe(
        Effect.catch((cause) =>
          isSuccess
            ? Effect.fail(
                new UpstreamOAuthError({
                  provider: 'maishift',
                  message: 'Failed to read maishift OAuth token response',
                  reason: 'invalid_response',
                  cause,
                }),
              )
            : Effect.succeed(''),
        ),
      )
      return {
        status: response.status,
        retryAfterHeader: response.headers['retry-after'],
        rawText: text,
      }
    }).pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: MAISHIFT_HTTP_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new UpstreamOAuthError({
              provider: 'maishift',
              message: 'maishift OAuth token request timed out',
              reason: 'upstream_error',
            }),
          ),
      }),
      Effect.catch((error) => {
        if (error instanceof UpstreamOAuthError) return Effect.fail(error)
        return Effect.fail(
          new UpstreamOAuthError({
            provider: 'maishift',
            message: 'Failed to reach maishift OAuth server',
            reason: 'upstream_error',
            cause: error,
          }),
        )
      }),
    )

    if (status < 200 || status >= 300) {
      return yield* classifyOAuthTokenFailure(status, rawText, retryAfterHeader)
    }

    const parsed = MaishiftTokenResponseSchema.safeParse(parseJsonSafe(rawText))
    if (!parsed.success) {
      return yield* new UpstreamOAuthError({
        provider: 'maishift',
        message: 'Unexpected response format from maishift OAuth token endpoint',
        reason: 'invalid_response',
        cause: parsed.error,
      })
    }

    return parsed.data
  })
}

function getMaishiftJson<T>(
  url: string,
  apiKey: string,
  schema: z.ZodType<T>,
  bearerToken?: string,
): Effect.Effect<T, MaishiftError, HttpClient> {
  return Effect.gen(function* () {
    const http = yield* HttpClient
    const headers: Record<string, string> = {
      'X-API-Key': apiKey,
      Accept: 'application/json',
    }
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`
    }

    const { status, retryAfterHeader, rawText } = yield* Effect.gen(function* () {
      const response = yield* http.get(url, { headers })
      const isSuccess = response.status >= 200 && response.status < 300
      const text = yield* response.text.pipe(
        Effect.catch((cause) =>
          isSuccess
            ? Effect.fail(
                new MaishiftError({
                  message: 'Failed to read maishift API response',
                  reason: 'invalid_response',
                  cause,
                }),
              )
            : Effect.succeed(''),
        ),
      )
      return {
        status: response.status,
        retryAfterHeader: response.headers['retry-after'],
        rawText: text,
      }
    }).pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: MAISHIFT_HTTP_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new MaishiftError({
              message: 'maishift API request timed out',
              reason: 'upstream_error',
            }),
          ),
      }),
      Effect.catch((error) => {
        if (error instanceof MaishiftError) return Effect.fail(error)
        return Effect.fail(
          new MaishiftError({
            message: 'Failed to reach maishift API',
            reason: 'upstream_error',
            cause: error,
          }),
        )
      }),
    )

    if (status < 200 || status >= 300) {
      return yield* classifyApiFailure(status, rawText, retryAfterHeader)
    }

    const parsed = schema.safeParse(parseJsonSafe(rawText))
    if (!parsed.success) {
      return yield* new MaishiftError({
        message: 'Unexpected response format from maishift API',
        reason: 'invalid_response',
        cause: parsed.error,
      })
    }
    return parsed.data
  })
}

/**
 * Fetches maishift's per-region song list used for same-title artist disambiguation, cached in-memory for 6 hours
 * per `(apiKey, region)` with single-flight locking.
 */
export function fetchSongs(region: MaishiftRegion) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const apiKey = yield* requireApiKey(config)
    const cacheKey = `${apiKey}:${region}`
    const now = yield* Clock.currentTimeMillis
    const cached = songsCache.get(cacheKey)
    if (cached && now - cached.fetchedAt < SONGS_CACHE_TTL_MS) {
      return cached.songs
    }

    return yield* Semaphore.withPermit(
      songsFetchLocks[region],
      Effect.gen(function* () {
        const currentNow = yield* Clock.currentTimeMillis
        const rechecked = songsCache.get(cacheKey)
        if (rechecked && currentNow - rechecked.fetchedAt < SONGS_CACHE_TTL_MS) {
          return rechecked.songs
        }
        const url = `${MAISHIFT_ORIGIN}/api/v1/songs?${new URLSearchParams({ region }).toString()}`
        const payload = yield* getMaishiftJson(url, apiKey, MaishiftSongsResponseSchema)
        songsCache.set(cacheKey, { fetchedAt: currentNow, songs: payload.songs })
        return payload.songs as ReadonlyArray<MaishiftSong>
      }),
    )
  })
}

/** Generates a PKCE-protected maishift OAuth authorization URL and stores a single-use state for `userId`. */
export function generateAuthorizationUrl(userId: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const { clientId } = yield* requireOAuthConfig(config)
    const database = yield* Database
    const { codeVerifier, codeChallenge } = yield* Effect.sync(() => generatePkcePair())

    const state = yield* createOAuthState(database, maishiftStateStore, (generatedState) =>
      database.query('Insert maishift OAuth state', (db) =>
        db.insert(maishiftOauthStates).values({
          state: generatedState,
          user_id: userId,
          code_verifier: codeVerifier,
        }),
      ),
    )

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: getCallbackUrl(config),
      scope: MAISHIFT_SCOPE,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    })

    return `${MAISHIFT_ORIGIN}/oauth/authorize?${params.toString()}`
  })
}

/**
 * Exchanges the authorization code using the single-use PKCE `code_verifier` bound to `state`,
 * verifying `viewerId` owns the state before persisting the resulting token pair.
 */
export function completeAuthorization(viewerId: string | undefined, code: string, state: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const { apiKey, clientId } = yield* requireOAuthConfig(config)
    const database = yield* Database

    const stateRow = yield* consumeOAuthState(database, maishiftStateStore, {
      provider: 'maishift',
      viewerId,
      state,
    })

    const ownerId = stateRow.user_id

    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const tokens = yield* postFormToken(apiKey, {
          grant_type: 'authorization_code',
          code,
          client_id: clientId,
          redirect_uri: getCallbackUrl(config),
          code_verifier: stateRow.code_verifier,
        }).pipe(
          Effect.mapError((error) =>
            // During initial code exchange, an upstream 4xx means the authorization code was rejected, not a stale connection.
            fromUpstreamOAuthError(
              error.reason === 'connection_expired'
                ? new UpstreamOAuthError({
                    provider: 'maishift',
                    message: error.message,
                    reason: 'upstream_error',
                    status: error.status,
                    cause: error.cause,
                  })
                : error,
            ),
          ),
        )

        const nowMs = yield* Clock.currentTimeMillis
        const now = new Date(nowMs)
        const expiresIn =
          tokens.expires_in && Number.isFinite(tokens.expires_in) && tokens.expires_in > 0
            ? tokens.expires_in
            : DEFAULT_EXPIRES_IN_SECONDS
        const expiresAt = new Date(nowMs + expiresIn * 1000)

        yield* database.query('Upsert maishift OAuth token', (db) =>
          db
            .insert(maishiftOauthTokens)
            .values({
              user_id: ownerId,
              access_token: tokens.access_token,
              refresh_token: tokens.refresh_token ?? '',
              expires_at: expiresAt,
              scope: tokens.scope ?? MAISHIFT_SCOPE,
              handle: null,
              created_at: now,
              updated_at: now,
            })
            .onConflictDoUpdate({
              target: maishiftOauthTokens.user_id,
              set: {
                access_token: tokens.access_token,
                refresh_token: tokens.refresh_token ?? '',
                expires_at: expiresAt,
                scope: tokens.scope ?? MAISHIFT_SCOPE,
                handle: null,
                updated_at: now,
              },
            }),
        )
      }),
    )
  })
}

/** Returns whether maishift is configured on the server and whether `userId` has a stored connection. */
export function getConnectionStatus(userId: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const database = yield* Database
    const configured = Boolean(config.maishift.apiKey)
    const oauthConfigured = Boolean(config.maishift.apiKey && config.maishift.clientId)
    const token = yield* maishiftTokenStore.findByUserId(database, userId)
    return {
      connected: Boolean(token),
      handle: token?.handle ?? null,
      configured,
      oauthConfigured,
    }
  })
}

/**
 * Fetches authenticated records for `userId` and `region`, rotating the single-use `refresh_token` under
 * a `FOR UPDATE` row lock if needed. Also fetches maishift's song catalog (best-effort) for artist disambiguation.
 */
export function fetchMyRecords(userId: string, region: MaishiftRegion) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const { apiKey, clientId } = yield* requireOAuthConfig(config)
    const database = yield* Database

    const accessToken = yield* getValidAccessTokenWithRotation(database, maishiftTokenStore, {
      provider: 'maishift',
      userId,
      refreshUpstream: (refreshToken): Effect.Effect<RefreshedOAuthTokens, UpstreamOAuthError, HttpClient> =>
        postFormToken(apiKey, {
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: clientId,
        }).pipe(
          Effect.map((tokens) => ({
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token,
            expiresInSeconds:
              tokens.expires_in && Number.isFinite(tokens.expires_in) && tokens.expires_in > 0
                ? tokens.expires_in
                : DEFAULT_EXPIRES_IN_SECONDS,
            scope: tokens.scope,
          })),
        ),
    }).pipe(Effect.catchTag('UpstreamOAuthError', (error) => Effect.fail(fromUpstreamOAuthError(error))))

    const recordsUrl = `${MAISHIFT_ORIGIN}/api/v1/me/records?${new URLSearchParams({ region }).toString()}`
    const [recordsRes, songs] = yield* Effect.all(
      [
        getMaishiftJson(recordsUrl, apiKey, MaishiftRecordsResponseSchema, accessToken).pipe(
          Effect.tapError((error) => {
            if (error.reason === 'connection_expired') {
              return maishiftTokenStore.deleteByUserId(database, userId).pipe(Effect.catch(() => Effect.void))
            }
            return Effect.void
          }),
        ),
        fetchSongs(region).pipe(Effect.catch(() => Effect.succeed([] as ReadonlyArray<MaishiftSong>))),
      ],
      { concurrency: 'unbounded' },
    )

    const resolvedHandle = recordsRes.handle ?? null
    if (resolvedHandle !== null) {
      yield* database
        .query('Update maishift handle on token', (db) =>
          db.update(maishiftOauthTokens).set({ handle: resolvedHandle }).where(eq(maishiftOauthTokens.user_id, userId)),
        )
        .pipe(Effect.catch(() => Effect.void))
    }

    return {
      handle: resolvedHandle,
      region: recordsRes.region,
      syncedAt: recordsRes.syncedAt,
      records: recordsRes.records,
      best: recordsRes.best,
      songs,
    } satisfies MaishiftRecordsPayload
  })
}

/** Fetches public profile records for a `@handle` and `region` without requiring a user OAuth connection. */
export function fetchPublicRecords(rawHandle: string, region: MaishiftRegion) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const apiKey = yield* requireApiKey(config)
    const handle = normalizeMaishiftHandle(rawHandle)
    if (!handle) {
      return yield* new MaishiftError({
        message: 'Invalid maishift handle',
        reason: 'invalid_handle',
        status: 400,
      })
    }

    const recordsUrl = `${MAISHIFT_ORIGIN}/api/v1/profiles/${encodeURIComponent(handle)}/records?${new URLSearchParams({ region }).toString()}`
    const [recordsRes, songs] = yield* Effect.all(
      [
        getMaishiftJson(recordsUrl, apiKey, MaishiftRecordsResponseSchema),
        fetchSongs(region).pipe(Effect.catch(() => Effect.succeed([] as ReadonlyArray<MaishiftSong>))),
      ],
      { concurrency: 'unbounded' },
    )

    return {
      handle: recordsRes.handle ?? handle,
      region: recordsRes.region,
      syncedAt: recordsRes.syncedAt,
      records: recordsRes.records,
      best: recordsRes.best,
      songs,
    } satisfies MaishiftRecordsPayload
  })
}

/** Disconnects `userId`'s maishift connection locally and revokes the token upstream on a best-effort basis. */
export function disconnect(userId: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const database = yield* Database
    const tokenRow = yield* maishiftTokenStore.findByUserId(database, userId)
    yield* maishiftTokenStore.deleteByUserId(database, userId)

    const tokenToRevoke = tokenRow?.refresh_token || tokenRow?.access_token
    if (tokenToRevoke && config.maishift.apiKey) {
      yield* revokeTokenBestEffort({
        provider: 'maishift',
        url: `${MAISHIFT_ORIGIN}/api/oauth/revoke`,
        token: tokenToRevoke,
        headers: { 'X-API-Key': config.maishift.apiKey },
      })
    }
  })
}

/** Best-effort revocation during account deletion before cascading rows remove `maishift_oauth_tokens`. */
export function revokeForDeletedUser(userId: string) {
  return disconnect(userId).pipe(
    Effect.catch((error) => {
      console.warn('maishift OAuth grant revocation issue during account deletion', error)
      return Effect.void
    }),
  )
}