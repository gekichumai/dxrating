import { Clock, Data, Duration, Effect } from 'effect'
import { HttpBody } from 'effect/http'
import { eq, lt } from 'drizzle-orm'
import { z } from 'zod'
import { AppConfig } from '../../config'
import { Database } from '../../db/index'
import { kamaitachiOauthStates, kamaitachiOauthTokens } from '../../db/schema'
import { HttpClient } from '../http-client'
import { consumeOAuthState, createOAuthState, type UpstreamOAuthStateStore } from '../upstream-oauth/connection'

export {
  UpstreamOAuthStateInvalid as KamaitachiStateInvalid,
  UpstreamOAuthStateMismatch as KamaitachiStateMismatch,
} from '../upstream-oauth/connection'

export const KAMAITACHI_ORIGIN = 'https://kamai.tachi.ac'
const KAMAITACHI_HTTP_TIMEOUT: Duration.Input = '30 seconds'

export type KamaitachiErrorReason =
  | 'not_configured'
  | 'not_connected'
  | 'connection_expired'
  | 'not_public'
  | 'not_found'
  | 'invalid_handle'
  | 'rate_limited'
  | 'invalid_response'
  | 'upstream_error'

export class KamaitachiError extends Data.TaggedError('KamaitachiError')<{
  readonly message: string
  readonly reason?: KamaitachiErrorReason
  readonly status?: number
  readonly retryAfter?: number
  readonly cause?: unknown
}> {}

const TachiEnvelopeSchema = z.object({
  success: z.boolean(),
  description: z.string().optional(),
  body: z.unknown().optional(),
})

const TachiTokenBodySchema = z.object({
  userID: z.union([z.number(), z.string()]).transform(String),
  token: z.string().min(1),
  permissions: z.record(z.string(), z.boolean()).optional(),
})

const TachiUserMeBodySchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  username: z.string().nullable().optional(),
})

export const KamaitachiSongSchema = z.object({
  id: z.union([z.string(), z.number()]),
  title: z.string(),
  artist: z.string().nullable().optional(),
  altTitles: z.array(z.string()).nullable().optional(),
})

export const KamaitachiPbSchema = z.object({
  chartID: z.string(),
  songID: z.union([z.string(), z.number()]),
  scoreData: z.object({
    percent: z.number(),
    lamp: z.string(),
    dxScore: z.number().nullable().optional(),
    optional: z
      .object({
        dxScore: z.number().nullable().optional(),
      })
      .nullable()
      .optional(),
  }),
  isPrimary: z.boolean().optional(),
})

export const KamaitachiChartSchema = z.object({
  chartID: z.string(),
  songID: z.union([z.string(), z.number()]).optional(),
  song: KamaitachiSongSchema.nullable().optional(),
  difficulty: z.string(),
  level: z.string().nullable().optional(),
  levelNum: z.number().nullable().optional(),
  isPrimary: z.boolean().optional(),
  data: z
    .object({
      inGameID: z.union([z.number(), z.string()]).nullable().optional(),
    })
    .nullable()
    .optional(),
})

const KamaitachiPbsBodySchema = z.object({
  pbs: z.array(KamaitachiPbSchema),
  charts: z.array(KamaitachiChartSchema),
  songs: z.array(KamaitachiSongSchema),
})

export type KamaitachiPb = z.infer<typeof KamaitachiPbSchema>
export type KamaitachiChart = z.infer<typeof KamaitachiChartSchema>
export type KamaitachiSong = z.infer<typeof KamaitachiSongSchema>

export type KamaitachiRecordsPayload = {
  readonly userId: string
  readonly username: string | null
  readonly pbs: ReadonlyArray<KamaitachiPb>
  readonly charts: ReadonlyArray<KamaitachiChart>
  readonly songs: ReadonlyArray<KamaitachiSong>
}

export type KamaitachiConnectionStatus = {
  readonly connected: boolean
  readonly userId: string | null
  readonly username: string | null
  readonly oauthConfigured: boolean
}

const kamaitachiStateStore: UpstreamOAuthStateStore<typeof kamaitachiOauthStates.$inferSelect> = {
  deleteExpired: (database, cutoff) =>
    database.query('Delete expired Kamaitachi OAuth states', (db) =>
      db.delete(kamaitachiOauthStates).where(lt(kamaitachiOauthStates.created_at, cutoff)),
    ),
  consumeByState: (database, state) =>
    database
      .query('Consume Kamaitachi OAuth state', (db) =>
        db.delete(kamaitachiOauthStates).where(eq(kamaitachiOauthStates.state, state)).returning(),
      )
      .pipe(Effect.map((rows) => rows[0])),
}

const kamaitachiTokenStore = {
  findByUserId: (database: typeof Database.Service, userId: string) =>
    database
      .query('Find Kamaitachi OAuth token', (db) =>
        db.select().from(kamaitachiOauthTokens).where(eq(kamaitachiOauthTokens.user_id, userId)).limit(1),
      )
      .pipe(Effect.map((rows) => rows[0])),
  deleteByUserId: (database: typeof Database.Service, userId: string) =>
    database.query('Delete Kamaitachi OAuth token', (db) =>
      db.delete(kamaitachiOauthTokens).where(eq(kamaitachiOauthTokens.user_id, userId)),
    ),
}

/** Trims whitespace and validates a Kamaitachi username or user ID (1-64 chars, no `/` or whitespace). */
export function normalizeKamaitachiUser(raw: string): string | null {
  const user = raw.trim()
  if (user.length < 1 || user.length > 64 || user.includes('/') || /\s/.test(user)) {
    return null
  }
  return user
}

function getCallbackUrl(config: typeof AppConfig.Service): string {
  return `${config.auth.url.replace(/\/$/, '')}/api/v1/io/import/kamaitachi/oauth_callback`
}

function requireOAuthConfig(
  config: typeof AppConfig.Service,
): Effect.Effect<{ clientId: string; clientSecret: string }, KamaitachiError> {
  if (!config.kamaitachi.clientId || !config.kamaitachi.clientSecret) {
    return Effect.fail(
      new KamaitachiError({
        message: 'Kamaitachi OAuth integration is not configured on this server',
        reason: 'not_configured',
      }),
    )
  }
  return Effect.succeed({ clientId: config.kamaitachi.clientId, clientSecret: config.kamaitachi.clientSecret })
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

function extractDescription(rawText: string): string | undefined {
  const parsed = TachiEnvelopeSchema.safeParse(parseJsonSafe(rawText))
  return parsed.success ? parsed.data.description : undefined
}

function unwrapTachiBody<T>(rawText: string, schema: z.ZodType<T>): T | KamaitachiError {
  const json = parseJsonSafe(rawText)
  const envelope = TachiEnvelopeSchema.safeParse(json)
  const payload = envelope.success ? (envelope.data.success ? envelope.data.body : undefined) : json
  if (envelope.success && !envelope.data.success) {
    const desc = envelope.data.description ?? 'Kamaitachi API returned success: false'
    return new KamaitachiError({ message: desc, reason: 'upstream_error' })
  }
  const parsed = schema.safeParse(payload)
  if (!parsed.success) {
    return new KamaitachiError({
      message: 'Unexpected response format from Kamaitachi API',
      reason: 'invalid_response',
      cause: parsed.error,
    })
  }
  return parsed.data
}

function requestTachi(
  method: 'GET' | 'POST',
  url: string,
  { bearerToken, jsonBody }: { bearerToken?: string; jsonBody?: unknown } = {},
): Effect.Effect<{ status: number; retryAfterHeader?: string; rawText: string }, KamaitachiError, HttpClient> {
  return Effect.gen(function* () {
    const http = yield* HttpClient
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`
    if (jsonBody !== undefined) headers['Content-Type'] = 'application/json'

    return yield* Effect.gen(function* () {
      const response =
        method === 'GET'
          ? yield* http.get(url, { headers })
          : yield* http.post(url, { headers, body: HttpBody.jsonUnsafe(jsonBody) })
      const text = yield* response.text.pipe(Effect.catch(() => Effect.succeed('')))
      return {
        status: response.status,
        retryAfterHeader: response.headers['retry-after'],
        rawText: text,
      }
    }).pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: KAMAITACHI_HTTP_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new KamaitachiError({
              message: 'Kamaitachi API request timed out',
              reason: 'upstream_error',
            }),
          ),
      }),
      Effect.catch((error) => {
        if (error instanceof KamaitachiError) return Effect.fail(error)
        return Effect.fail(
          new KamaitachiError({
            message: 'Failed to reach Kamaitachi API',
            reason: 'upstream_error',
            cause: error,
          }),
        )
      }),
    )
  })
}

function classifyApiError(status: number, rawText: string, retryAfterHeader?: string): KamaitachiError {
  const retryAfter = parseRetryAfter(retryAfterHeader)
  const description = extractDescription(rawText)

  if (status === 401 || status === 403) {
    return new KamaitachiError({
      message: description || 'Kamaitachi authorization expired or was denied',
      reason: 'connection_expired',
      status,
    })
  }
  if (status === 404) {
    return new KamaitachiError({
      message: description || 'Kamaitachi user not found',
      reason: 'not_found',
      status,
    })
  }
  if (status === 429) {
    return new KamaitachiError({
      message: description || 'Kamaitachi API rate limit exceeded',
      reason: 'rate_limited',
      status,
      retryAfter,
    })
  }
  return new KamaitachiError({
    message: description || `Kamaitachi API returned ${status}`,
    reason: 'upstream_error',
    status,
  })
}

/**
 * Generates a Kamaitachi OAuth authorization URL and stores a single-use state for `userId`.
 * Note: Tachi v3 uses `clientID` and `context` query parameters on `/oauth/request-auth`.
 */
export function generateAuthorizationUrl(userId: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const { clientId } = yield* requireOAuthConfig(config)
    const database = yield* Database

    const state = yield* createOAuthState(database, kamaitachiStateStore, (generatedState) =>
      database.query('Insert Kamaitachi OAuth state', (db) =>
        db.insert(kamaitachiOauthStates).values({
          state: generatedState,
          user_id: userId,
        }),
      ),
    )

    const params = new URLSearchParams({
      clientID: clientId,
      context: state,
    })

    return `${KAMAITACHI_ORIGIN}/oauth/request-auth?${params.toString()}`
  })
}

/**
 * Exchanges the authorization `code` with Kamaitachi, fetches `/api/v1/users/me`, and persists the token for the
 * owning DXRating user after atomically consuming `state`.
 */
export function completeAuthorization(viewerId: string | undefined, code: string, state: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const { clientId, clientSecret } = yield* requireOAuthConfig(config)
    const database = yield* Database

    const stateRow = yield* consumeOAuthState(database, kamaitachiStateStore, {
      provider: 'Kamaitachi',
      viewerId,
      state,
    })

    const ownerId = stateRow.user_id

    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const tokenResponse = yield* requestTachi('POST', `${KAMAITACHI_ORIGIN}/api/v1/oauth/token`, {
          jsonBody: {
            client_id: clientId,
            client_secret: clientSecret,
            grant_type: 'authorization_code',
            redirect_uri: getCallbackUrl(config),
            code,
          },
        })

        if (tokenResponse.status < 200 || tokenResponse.status >= 300) {
          const failure = classifyApiError(tokenResponse.status, tokenResponse.rawText, tokenResponse.retryAfterHeader)
          // During code exchange, 401/403 means code was rejected rather than a stale stored connection.
          return yield* failure.reason === 'connection_expired'
            ? new KamaitachiError({ ...failure, reason: 'upstream_error' })
            : failure
        }

        const tokenBody = unwrapTachiBody(tokenResponse.rawText, TachiTokenBodySchema)
        if (tokenBody instanceof KamaitachiError) return yield* tokenBody

        const meResponse = yield* requestTachi('GET', `${KAMAITACHI_ORIGIN}/api/v1/users/me`, {
          bearerToken: tokenBody.token,
        })

        let tachiUserId = tokenBody.userID
        let tachiUsername: string | null = null
        if (meResponse.status >= 200 && meResponse.status < 300) {
          const meBody = unwrapTachiBody(meResponse.rawText, TachiUserMeBodySchema)
          if (!(meBody instanceof KamaitachiError)) {
            tachiUserId = meBody.id
            tachiUsername = meBody.username ?? null
          }
        } else if (meResponse.status === 401 || meResponse.status === 403) {
          return yield* new KamaitachiError({
            message: 'Kamaitachi rejected the newly issued access token',
            reason: 'upstream_error',
            status: meResponse.status,
          })
        }

        const now = new Date(yield* Clock.currentTimeMillis)
        yield* database.query('Upsert Kamaitachi OAuth token', (db) =>
          db
            .insert(kamaitachiOauthTokens)
            .values({
              user_id: ownerId,
              access_token: tokenBody.token,
              tachi_user_id: tachiUserId,
              tachi_username: tachiUsername,
              created_at: now,
              updated_at: now,
            })
            .onConflictDoUpdate({
              target: kamaitachiOauthTokens.user_id,
              set: {
                access_token: tokenBody.token,
                tachi_user_id: tachiUserId,
                tachi_username: tachiUsername,
                updated_at: now,
              },
            }),
        )
      }),
    )
  })
}

/** Returns whether Kamaitachi OAuth is configured and whether `userId` has a stored connection. */
export function getConnectionStatus(userId: string) {
  return Effect.gen(function* () {
    const config = yield* AppConfig
    const database = yield* Database
    const oauthConfigured = Boolean(config.kamaitachi.clientId && config.kamaitachi.clientSecret)
    const token = yield* kamaitachiTokenStore.findByUserId(database, userId)
    return {
      connected: Boolean(token),
      userId: token?.tachi_user_id ?? null,
      username: token?.tachi_username ?? null,
      oauthConfigured,
    } satisfies KamaitachiConnectionStatus
  })
}

function fetchPbsForUser(
  targetUser: string,
  bearerToken?: string,
): Effect.Effect<z.infer<typeof KamaitachiPbsBodySchema>, KamaitachiError, HttpClient> {
  return Effect.gen(function* () {
    const url = `${KAMAITACHI_ORIGIN}/api/v1/users/${encodeURIComponent(targetUser)}/games/maimaidx/pbs/all`
    const response = yield* requestTachi('GET', url, { bearerToken })

    if (response.status === 404) {
      const description = extractDescription(response.rawText) ?? response.rawText
      if (/has not played maimaidx/i.test(description)) {
        return { pbs: [], charts: [], songs: [] }
      }
      if (/does not exist/i.test(description)) {
        return yield* new KamaitachiError({
          message: description,
          reason: 'not_found',
          status: 404,
        })
      }
      return yield* new KamaitachiError({
        message: description || 'Kamaitachi profile not found',
        reason: 'not_found',
        status: 404,
      })
    }

    if (response.status < 200 || response.status >= 300) {
      if (!bearerToken && response.status === 403) {
        return yield* new KamaitachiError({
          message: extractDescription(response.rawText) || 'This Kamaitachi profile is private',
          reason: 'not_public',
          status: 403,
        })
      }
      return yield* classifyApiError(response.status, response.rawText, response.retryAfterHeader)
    }

    const body = unwrapTachiBody(response.rawText, KamaitachiPbsBodySchema)
    if (body instanceof KamaitachiError) {
      if (/has not played maimaidx/i.test(body.message)) {
        return { pbs: [], charts: [], songs: [] }
      }
      if (/does not exist/i.test(body.message)) {
        return yield* new KamaitachiError({ ...body, reason: 'not_found' })
      }
      return yield* body
    }
    return body
  })
}

/** Fetches PBs for the signed-in user's connected Kamaitachi account, mapping 401/403 to `connection_expired`. */
export function fetchMyRecords(userId: string) {
  return Effect.gen(function* () {
    const database = yield* Database
    const tokenRow = yield* kamaitachiTokenStore.findByUserId(database, userId)
    if (!tokenRow) {
      return yield* new KamaitachiError({
        message: 'No Kamaitachi connection found. Please authorize first.',
        reason: 'not_connected',
      })
    }

    const payload = yield* fetchPbsForUser(tokenRow.tachi_user_id, tokenRow.access_token).pipe(
      Effect.tapError((error) => {
        if (error.reason === 'connection_expired') {
          return kamaitachiTokenStore.deleteByUserId(database, userId).pipe(Effect.catch(() => Effect.void))
        }
        return Effect.void
      }),
    )

    return {
      userId: tokenRow.tachi_user_id,
      username: tokenRow.tachi_username ?? null,
      pbs: payload.pbs,
      charts: payload.charts,
      songs: payload.songs,
    } satisfies KamaitachiRecordsPayload
  })
}

/** Fetches public Kamaitachi PBs for a username or user ID without requiring user OAuth tokens. */
export function fetchPublicRecords(rawUser: string) {
  return Effect.gen(function* () {
    const user = normalizeKamaitachiUser(rawUser)
    if (!user) {
      return yield* new KamaitachiError({
        message: 'Invalid Kamaitachi username or user ID',
        reason: 'invalid_handle',
        status: 400,
      })
    }

    const payload = yield* fetchPbsForUser(user)
    return {
      userId: user,
      username: /^\d+$/.test(user) ? null : user,
      pbs: payload.pbs,
      charts: payload.charts,
      songs: payload.songs,
    } satisfies KamaitachiRecordsPayload
  })
}

/** Disconnects `userId`'s Kamaitachi connection locally. */
export function disconnect(userId: string) {
  return Effect.gen(function* () {
    const database = yield* Database
    yield* kamaitachiTokenStore.deleteByUserId(database, userId)
  })
}

/** Cleanup helper during account deletion before cascading rows remove `kamaitachi_oauth_tokens`. */
export function revokeForDeletedUser(userId: string) {
  return disconnect(userId).pipe(
    Effect.catch((error) => {
      console.warn('Kamaitachi token cleanup issue during account deletion', error)
      return Effect.void
    }),
  )
}