import { Clock, Data, Duration, Effect } from 'effect'
import { HttpBody } from 'effect/http'
import { eq, lt } from 'drizzle-orm'
import { z } from 'zod'
import { AppConfig } from '../../config'
import { Database } from '../../db/index'
import { divingFishOauthStates, divingFishOauthTokens } from '../../db/schema'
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
  UpstreamOAuthStateInvalid as DivingFishStateInvalid,
  UpstreamOAuthStateMismatch as DivingFishStateMismatch,
} from '../upstream-oauth/connection'

export const DIVING_FISH_AUTH_ORIGIN = 'https://auth.diving-fish.com'
export const DIVING_FISH_API_ORIGIN = 'https://www.diving-fish.com'
// Read-only scope: never request prober.records.write.
export const DIVING_FISH_SCOPE = 'openid profile prober.records.read'
const DIVING_FISH_HTTP_TIMEOUT: Duration.Input = '30 seconds'
const DEFAULT_EXPIRES_IN_SECONDS = 3600

export type DivingFishErrorReason =
  | 'not_configured'
  | 'not_connected'
  | 'connection_expired'
  | 'rate_limited'
  | 'invalid_response'
  | 'upstream_error'

export class DivingFishError extends Data.TaggedError('DivingFishError')<{
  readonly message: string
  readonly reason?: DivingFishErrorReason
  readonly status?: number
  readonly retryAfter?: number
  readonly cause?: unknown
}> {}

const DivingFishTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  expires_in: z.number().nullable().optional(),
  refresh_token: z.string().nullable().optional(),
  scope: z.string().nullable().optional(),
})

export const DivingFishRecordSchema = z.object({
  achievements: z.number(),
  fc: z.string().nullable().optional(),
  fs: z.string().nullable().optional(),
  level_index: z.number().int(),
  title: z.string(),
  type: z.string(),
  song_id: z.number().int(),
  dxScore: z.number().optional(),
})

const DivingFishPlayerRecordsResponseSchema = z.object({
  username: z.string(),
  nickname: z.string().nullable().optional(),
  rating: z.number().nullable().optional(),
  additional_rating: z.number().nullable().optional(),
  plate: z.string().nullable().optional(),
  records: z.array(z.unknown()),
})

const DivingFishB50QueryResponseSchema = z.object({
  charts: z.object({
    dx: z.array(z.unknown()),
    sd: z.array(z.unknown()),
  }),
})

const OAuthErrorBodySchema = z.object({
  error: z.string(),
  error_description: z.string().nullable().optional(),
})

export type DivingFishRecord = z.infer<typeof DivingFishRecordSchema>
export type DivingFishRecordsPayload = {
  readonly username: string
  readonly nickname: string | null
  readonly rating: number | null
  readonly additional_rating: number | null
  readonly plate: string | null
  readonly records: ReadonlyArray<unknown>
  readonly charts: { readonly dx: ReadonlyArray<unknown>; readonly sd: ReadonlyArray<unknown> } | null
}

export type DivingFishConnectionStatus = {
  readonly connected: boolean
  readonly username: string | null
  readonly oauthConfigured: boolean
}

const divingFishStateStore: UpstreamOAuthStateStore<typeof divingFishOauthStates.$inferSelect> = {
  deleteExpired: (database, cutoff) =>
    database.query('Delete expired Diving-Fish OAuth states', (db) =>
      db.delete(divingFishOauthStates).where(lt(divingFishOauthStates.created_at, cutoff)),
    ),
  consumeByState: (database, state) =>
    database
      .query('Consume Diving-Fish OAuth state', (db) =>
        db.delete(divingFishOauthStates).where(eq(divingFishOauthStates.state, state)).returning(),
      )
      .pipe(Effect.map((rows) => rows[0])),
}

const divingFishTokenStore: UpstreamOAuthTokenStore<typeof divingFishOauthTokens.$inferSelect> = {
  findByUserId: (database, userId) =>
    database
      .query('Find Diving-Fish OAuth token', (db) =>
        db.select().from(divingFishOauthTokens).where(eq(divingFishOauthTokens.user_id, userId)).limit(1),
      )
      .pipe(Effect.map((rows) => rows[0])),
  lockByUserId: (database, userId) =>
    database
      .query('Lock Diving-Fish OAuth token FOR UPDATE', (db) =>
        db.select().from(divingFishOauthTokens).where(eq(divingFishOauthTokens.user_id, userId)).for('update').limit(1),
      )
      .pipe(Effect.map((rows) => rows[0])),
  updateTokens: (database, userId, tokens) =>
    database.query('Update Diving-Fish OAuth token', (db) =>
      db.update(divingFishOauthTokens).set(tokens).where(eq(divingFishOauthTokens.user_id, userId)),
    ),
  deleteByUserId: (database, userId) =>
    database.query('Delete Diving-Fish OAuth token', (db) =>
      db.delete(divingFishOauthTokens).where(eq(divingFishOauthTokens.user_id, userId)),
    ),
}

function getCallbackUrl(config: typeof AppConfig.Service): string {
  return `${config.auth.url.replace(/\/$/, '')}/api/v1/io/import/diving-fish/oauth_callback`
}

function requireOAuthConfig(
  config: typeof AppConfig.Service,
): Effect.Effect<{ clientId: string; clientSecret: string }, DivingFishError> {
  if (!config.divingFish.clientId || !config.divingFish.clientSecret) {
    return Effect.fail(
      new DivingFishError({
        message: 'Diving-Fish OAuth integration is not configured on this server',
        reason: 'not_configured',
      }),
    )
  }
  return Effect.succeed({ clientId: config.divingFish.clientId, clientSecret: config.divingFish.clientSecret })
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

function classifyOAuthTokenFailure(status: number, bodyText: string, retryAfterHeader?: string): UpstreamOAuthError {
  const retryAfter = parseRetryAfter(retryAfterHeader)
  const parsed = OAuthErrorBodySchema.safeParse(parseJsonSafe(bodyText))
  const code = parsed.success ? parsed.data.error : undefined
  const description = parsed.success ? parsed.data.error_description : undefined

  if (code === 'slow_down' || status === 429) {
    return new UpstreamOAuthError({
      provider: 'diving-fish',
      message: description || 'Diving-Fish OAuth rate limit exceeded',
      reason: 'rate_limited',
      status,
      retryAfter,
    })
  }

  if (status >= 400 && status < 500) {
    return new UpstreamOAuthError({
      provider: 'diving-fish',
      message: description || `Diving-Fish OAuth token rejected (${code ?? status})`,
      reason: 'connection_expired',
      status,
    })
  }

  return new UpstreamOAuthError({
    provider: 'diving-fish',
    message: description || `Diving-Fish OAuth endpoint returned ${status}`,
    reason: 'upstream_error',
    status,
  })
}

const fromUpstreamOAuthError = (error: UpstreamOAuthError): DivingFishError =>
  new DivingFishError({
    message: error.message,
    reason: error.reason ?? 'upstream_error',
    status: error.status,
    retryAfter: error.retryAfter,
    cause: error.cause,
  })

function postFormToken(
  params: Record<string, string>,
): Effect.Effect<z.infer<typeof DivingFishTokenResponseSchema>, UpstreamOAuthError, HttpClient> {
  return Effect.gen(function* () {
    const http = yield* HttpClient
    const body = new URLSearchParams(params).toString()
    const { status, retryAfterHeader, rawText } = yield* Effect.gen(function* () {
      const response = yield* http.post(`${DIVING_FISH_AUTH_ORIGIN}/oauth/token`, {
        headers: {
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
                  provider: 'diving-fish',
                  message: 'Failed to read Diving-Fish OAuth token response',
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
        duration: DIVING_FISH_HTTP_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new UpstreamOAuthError({
              provider: 'diving-fish',
              message: 'Diving-Fish OAuth token request timed out',
              reason: 'upstream_error',
            }),
          ),
      }),
      Effect.catch((error) => {
        if (error instanceof UpstreamOAuthError) return Effect.fail(error)
        return Effect.fail(
          new UpstreamOAuthError({
            provider: 'diving-fish',
            message: 'Failed to reach Diving-Fish OAuth server',
            reason: 'upstream_error',
            cause: error,
          }),
        )
      }),
    )

    if (status < 200 || status >= 300) {
      return yield* classifyOAuthTokenFailure(status, rawText, retryAfterHeader)
    }

    const parsed = DivingFishTokenResponseSchema.safeParse(parseJsonSafe(rawText))
    if (!parsed.success) {
      return yield* new UpstreamOAuthError({
        provider: 'diving-fish',
        message: 'Unexpected response format from Diving-Fish OAuth token endpoint',
        reason: 'invalid_response',
        cause: parsed.error,
      })
    }

    return parsed.data
  })
}

function classifyApiFailure(status: number, retryAfterHeader?: string): DivingFishError {
  const retryAfter = parseRetryAfter(retryAfterHeader)
  if (status === 401 || status === 403) {
    return new DivingFishError({
      message: 'Diving-Fish authorization expired or was revoked. Please reconnect.',
      reason: 'connection_expired',
      status,
    })
  }
  if (status === 429) {
    return new DivingFishError({
      message: 'Diving-Fish API rate limit exceeded',
      reason: 'rate_limited',
      status,
      retryAfter,
    })
  }
  return new DivingFishError({
    message: `Diving-Fish API returned ${status}`,
    reason: 'upstream_error',
    status,
  })
}

function requestDivingFishJson<T>(
  method: 'GET' | 'POST',
  url: string,
  bearerToken: string,
  schema: z.ZodType<T>,
  jsonBody?: unknown,
): Effect.Effect<T, DivingFishError, HttpClient> {
  return Effect.gen(function* () {
    const http = yield* HttpClient
    const headers: Record<string, string> = {
      Authorization: `Bearer ${bearerToken}`,
      Accept: 'application/json',
    }
    if (jsonBody !== undefined) {
      headers['Content-Type'] = 'application/json'
    }

    const { status, retryAfterHeader, rawText } = yield* Effect.gen(function* () {
      const response =
        method === 'GET'
          ? yield* http.get(url, { headers })
          : yield* http.post(url, { headers, body: HttpBody.jsonUnsafe(jsonBody) })
      const isSuccess = response.status >= 200 && response.status < 300
      const text = yield* response.text.pipe(
        Effect.catch((cause) =>
          isSuccess
            ? Effect.fail(
                new DivingFishError({
                  message: 'Failed to read Diving-Fish API response',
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
        duration: DIVING_FISH_HTTP_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new DivingFishError({
              message: 'Diving-Fish API request timed out',
              reason: 'upstream_error',
            }),
          ),
      }),
      Effect.catch((error) => {
        if (error instanceof DivingFishError) return Effect.fail(error)
        return Effect.fail(
          new DivingFishError({
            message: 'Failed to reach Diving-Fish API',
            reason: 'upstream_error',
            cause: error,
          }),
        )
      }),
    )

    if (status < 200 || status >= 300) {
      return yield* classifyApiFailure(status, retryAfterHeader)
    }

    const parsed = schema.safeParse(parseJsonSafe(rawText))
    if (!parsed.success) {
      return yield* new DivingFishError({
        message: 'Unexpected response format from Diving-Fish API',
        reason: 'invalid_response',
        cause: parsed.error,
      })
    }
    return parsed.data
  })
}

/** Generates a PKCE-protected Diving-Fish OAuth authorization URL and stores a single-use state for `userId`. */
export function generateAuthorizationUrl(userId: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const { clientId } = yield* requireOAuthConfig(config)
    const database = yield* Database
    const { codeVerifier, codeChallenge } = yield* Effect.sync(() => generatePkcePair())

    const state = yield* createOAuthState(database, divingFishStateStore, (generatedState) =>
      database.query('Insert Diving-Fish OAuth state', (db) =>
        db.insert(divingFishOauthStates).values({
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
      scope: DIVING_FISH_SCOPE,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    })

    return `${DIVING_FISH_AUTH_ORIGIN}/oauth/authorize?${params.toString()}`
  })
}

/**
 * Exchanges the authorization code using the single-use PKCE `code_verifier` bound to `state`,
 * verifying `viewerId` owns the state before persisting the resulting token pair.
 */
export function completeAuthorization(viewerId: string | undefined, code: string, state: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const { clientId, clientSecret } = yield* requireOAuthConfig(config)
    const database = yield* Database

    const stateRow = yield* consumeOAuthState(database, divingFishStateStore, {
      provider: 'Diving-Fish',
      viewerId,
      state,
    })

    const ownerId = stateRow.user_id

    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const tokens = yield* postFormToken({
          grant_type: 'authorization_code',
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: getCallbackUrl(config),
          code_verifier: stateRow.code_verifier,
        }).pipe(
          Effect.mapError((error) =>
            fromUpstreamOAuthError(
              error.reason === 'connection_expired'
                ? new UpstreamOAuthError({
                    provider: 'diving-fish',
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

        yield* database.query('Upsert Diving-Fish OAuth token', (db) =>
          db
            .insert(divingFishOauthTokens)
            .values({
              user_id: ownerId,
              access_token: tokens.access_token,
              refresh_token: tokens.refresh_token ?? '',
              expires_at: expiresAt,
              scope: tokens.scope ?? DIVING_FISH_SCOPE,
              df_username: null,
              created_at: now,
              updated_at: now,
            })
            .onConflictDoUpdate({
              target: divingFishOauthTokens.user_id,
              set: {
                access_token: tokens.access_token,
                refresh_token: tokens.refresh_token ?? '',
                expires_at: expiresAt,
                scope: tokens.scope ?? DIVING_FISH_SCOPE,
                df_username: null,
                updated_at: now,
              },
            }),
        )
      }),
    )
  })
}

/** Returns whether Diving-Fish OAuth is configured on the server and whether `userId` has a stored connection. */
export function getConnectionStatus(userId: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const database = yield* Database
    const oauthConfigured = Boolean(config.divingFish.clientId && config.divingFish.clientSecret)
    const token = yield* divingFishTokenStore.findByUserId(database, userId)
    return {
      connected: Boolean(token),
      username: token?.df_username ?? null,
      oauthConfigured,
    } satisfies DivingFishConnectionStatus
  })
}

/**
 * Fetches full Diving-Fish player records for `userId` using stored OAuth credentials (refreshing under `FOR UPDATE`
 * when needed), plus best-effort B50 bucket hints from `/query/player`.
 */
export function fetchMyRecords(userId: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const { clientId, clientSecret } = yield* requireOAuthConfig(config)
    const database = yield* Database

    const accessToken = yield* getValidAccessTokenWithRotation(database, divingFishTokenStore, {
      provider: 'Diving-Fish',
      userId,
      refreshUpstream: (refreshToken): Effect.Effect<RefreshedOAuthTokens, UpstreamOAuthError, HttpClient> =>
        postFormToken({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: clientId,
          client_secret: clientSecret,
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

    const [recordsRes, b50Res] = yield* Effect.all(
      [
        requestDivingFishJson(
          'GET',
          `${DIVING_FISH_API_ORIGIN}/api/maimaidxprober/player/records`,
          accessToken,
          DivingFishPlayerRecordsResponseSchema,
        ).pipe(
          Effect.tapError((error) => {
            if (error.reason === 'connection_expired') {
              return divingFishTokenStore.deleteByUserId(database, userId).pipe(Effect.catch(() => Effect.void))
            }
            return Effect.void
          }),
        ),
        requestDivingFishJson(
          'POST',
          `${DIVING_FISH_API_ORIGIN}/api/maimaidxprober/query/player`,
          accessToken,
          DivingFishB50QueryResponseSchema,
          { b50: true },
        ).pipe(Effect.catch(() => Effect.succeed(null))),
      ],
      { concurrency: 'unbounded' },
    )

    if (recordsRes.username) {
      yield* database
        .query('Update Diving-Fish username on token', (db) =>
          db
            .update(divingFishOauthTokens)
            .set({ df_username: recordsRes.username })
            .where(eq(divingFishOauthTokens.user_id, userId)),
        )
        .pipe(Effect.catch(() => Effect.void))
    }

    return {
      username: recordsRes.username,
      nickname: recordsRes.nickname ?? null,
      rating: recordsRes.rating ?? null,
      additional_rating: recordsRes.additional_rating ?? null,
      plate: recordsRes.plate ?? null,
      records: recordsRes.records,
      charts: b50Res?.charts ?? null,
    } satisfies DivingFishRecordsPayload
  })
}

/** Disconnects `userId`'s Diving-Fish connection locally and revokes the token upstream on a best-effort basis. */
export function disconnect(userId: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const database = yield* Database
    const tokenRow = yield* divingFishTokenStore.findByUserId(database, userId)
    yield* divingFishTokenStore.deleteByUserId(database, userId)

    const tokenToRevoke = tokenRow?.refresh_token || tokenRow?.access_token
    if (tokenToRevoke && config.divingFish.clientId && config.divingFish.clientSecret) {
      yield* revokeTokenBestEffort({
        provider: 'Diving-Fish',
        url: `${DIVING_FISH_AUTH_ORIGIN}/oauth/revoke`,
        token: tokenToRevoke,
        extraParams: {
          client_id: config.divingFish.clientId,
          client_secret: config.divingFish.clientSecret,
        },
      })
    }
  })
}

/** Best-effort revocation during account deletion before cascading rows remove `diving_fish_oauth_tokens`. */
export function revokeForDeletedUser(userId: string) {
  return disconnect(userId).pipe(
    Effect.catch((error) => {
      console.warn('Diving-Fish OAuth grant revocation issue during account deletion', error)
      return Effect.void
    }),
  )
}