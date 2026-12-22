import { randomUUID } from 'node:crypto'
import { Effect } from 'effect'
import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

// Turnstile on, as in production: auth.ts registers the captcha plugin only when a secret is configured
vi.hoisted(() => {
  process.env.TURNSTILE_SECRET_KEY = 'auth-endpoint-policy-test-secret'
})

import { createEmailVerificationToken } from 'better-auth/api'
import { createAuth } from '../auth'
import { AppConfig } from '../config'
import { Database } from '../db/index'
import { AUTH_ENDPOINT_POLICY, type AuthEndpointPath, type AuthEndpointPolicy } from '../lib/auth-endpoint-policy'
import { makeEvpVerifier } from '../lib/email-verification-protocol/verifier'
import { appRuntime } from '../runtime'
import { nodeEvpTransport } from '../services/email-verification-protocol'
import { Mailer } from '../services/mailer'
import { cleanDatabase, extractSessionCookie, getBaseUrl, setupTestServer, teardownTestServer } from './setup'
import { ORIGIN } from './webauthn'

/**
 * Checks every HTTP endpoint Better Auth serves against AUTH_ENDPOINT_POLICY in src/lib/auth-endpoint-policy.ts, and
 * each entry's protection against the running server. #679 shipped passkey sign-up answering USER_ALREADY_EXISTS
 * before any Turnstile check, and #685 a mailed link that verified an account for whoever clicked it.
 */

const pool = new Pool({ connectionString: process.env.DATABASE_URL })

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

let auth: ReturnType<typeof createAuth>

beforeAll(async () => {
  await setupTestServer()
  auth = await appRuntime.runPromise(
    Effect.gen(function* () {
      return createAuth(yield* Database, yield* AppConfig, yield* Mailer, makeEvpVerifier(nodeEvpTransport))
    }),
  )
  // Cloudflare rejects every token; requests to the test server go through
  const realFetch = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    return url.startsWith(SITEVERIFY_URL)
      ? Promise.resolve(Response.json({ success: false, 'error-codes': ['invalid-input-response'] }))
      : realFetch(input, init)
  })
})
beforeEach(cleanDatabase)
afterAll(async () => {
  vi.restoreAllMocks()
  await pool.end()
  await teardownTestServer()
})

/** The parts of a Zod 4 schema's definition that {@link sample} reads */
interface ZodLike {
  readonly def?: {
    readonly type: string
    readonly shape?: Record<string, ZodLike>
    readonly innerType?: ZodLike
    readonly in?: ZodLike
    readonly options?: readonly ZodLike[]
    readonly entries?: Record<string, string>
    readonly values?: readonly unknown[]
    readonly format?: string
  }
}

const isOptional = (schema: ZodLike | undefined) => schema?.def?.type === 'optional'

/** The smallest value `schema` accepts, so that a probe gets past Better Auth's request validation */
const sample = (schema: ZodLike | undefined): unknown => {
  const def = schema?.def
  switch (def?.type) {
    case 'object':
      return Object.fromEntries(
        Object.entries(def.shape ?? {})
          .filter(([, field]) => !isOptional(field))
          .map(([key, field]) => [key, sample(field)]),
      )
    case 'optional':
    case 'default':
    case 'nullable':
      return sample(def.innerType)
    case 'pipe':
      return sample(def.in)
    case 'union':
      return sample(def.options?.[0])
    case 'string':
      return def.format === 'email' ? 'probe@example.com' : 'probe-value-123'
    case 'boolean':
      return false
    case 'number':
      return 0
    case 'enum':
      return Object.values(def.entries ?? {})[0]
    case 'literal':
      return def.values?.[0]
    case 'array':
      return []
    default:
      return {}
  }
}

/** Every field of an object schema (or of the first object of a union), optional or not */
const fieldsOf = (schema: ZodLike | undefined): string[] => {
  const def = schema?.def
  if (def?.type === 'object') return Object.keys(def.shape ?? {})
  if (def?.type === 'optional' || def?.type === 'nullable' || def?.type === 'default') return fieldsOf(def.innerType)
  if (def?.type === 'union') return (def.options ?? []).flatMap(fieldsOf)
  return []
}

interface HttpEndpoint {
  readonly path: string
  readonly method: string
  readonly body: ZodLike | undefined
  readonly query: ZodLike | undefined
}

/** The endpoints Better Auth's router serves: every `auth.api` endpoint with a path that isn't server-only */
const httpEndpoints = (): HttpEndpoint[] =>
  Object.values(auth.api as Record<string, unknown>).flatMap((value) => {
    const endpoint = value as {
      path?: string
      options?: {
        method?: string | readonly string[]
        metadata?: { SERVER_ONLY?: boolean }
        body?: ZodLike
        query?: ZodLike
      }
    }
    if (!endpoint.path || !endpoint.options || endpoint.options.metadata?.SERVER_ONLY) return []
    const methods = endpoint.options.method
    return [
      {
        path: endpoint.path,
        method: (Array.isArray(methods) ? methods[0] : methods) ?? 'GET',
        body: endpoint.options.body,
        query: endpoint.options.query,
      },
    ]
  })

const endpointAt = (path: string) => {
  const endpoint = httpEndpoints().find((candidate) => candidate.path === path)
  if (!endpoint) throw new Error(`Better Auth serves no ${path}`)
  return endpoint
}

const entries = () => Object.entries(AUTH_ENDPOINT_POLICY) as [AuthEndpointPath, AuthEndpointPolicy][]
const pathsWith = (policy: AuthEndpointPolicy) =>
  entries()
    .filter(([, entry]) => entry === policy)
    .map(([path]) => path)

/**
 * Fields that name an account, or can carry one: an endpoint that takes one without a session needs a bot check.
 * `context` is a JSON string that passkey sign-up carries the address in (#679).
 */
const IDENTIFIER_FIELDS = new Set(['email', 'newEmail', 'username', 'phoneNumber', 'userId', 'context'])

const call = (
  method: string,
  path: string,
  init: { body?: unknown; query?: unknown; cookie?: string; captcha?: string } = {},
) => {
  const url = new URL(`${getBaseUrl()}/api/auth${path.replace(/:[^/]+/g, 'probe')}`)
  for (const [key, value] of Object.entries((init.query ?? {}) as Record<string, unknown>)) {
    url.searchParams.set(key, String(value))
  }
  return fetch(url, {
    method,
    redirect: 'manual',
    headers: {
      Origin: ORIGIN,
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
      ...(init.cookie ? { Cookie: init.cookie } : {}),
      ...(init.captcha ? { 'x-captcha-response': init.captcha } : {}),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(init.body ?? {}) }),
  })
}

/** Makes an account without going through Turnstile (a server call), and its session cookie */
const accountFor = async (email: string) => {
  const response = await auth.api.signUpEmail({
    body: { email, password: 'password123', name: 'Policy' },
    asResponse: true,
  })
  expect(response.status, `sign-up of ${email}`).toBe(200)
  const { user } = (await response.json()) as { user: { id: string; email: string } }
  return { ...user, cookie: extractSessionCookie(response) }
}

describe('auth endpoint policy', () => {
  it('classifies every endpoint Better Auth serves, and only those', () => {
    const served = [...new Set(httpEndpoints().map(({ path }) => path))]
    const classified = new Set<string>(Object.keys(AUTH_ENDPOINT_POLICY))
    expect(
      served.filter((path) => !classified.has(path)),
      'Add each endpoint to AUTH_ENDPOINT_POLICY in src/lib/auth-endpoint-policy.ts with the protection it needs ' +
        '(session, turnstile, turnstile-in-context, mailed-link-owner-session, or exempt with a reason)',
    ).toEqual([])
    expect(
      [...classified].filter((path) => !served.includes(path)),
      'Better Auth no longer serves these: remove them from AUTH_ENDPOINT_POLICY in src/lib/auth-endpoint-policy.ts',
    ).toEqual([])
  })

  it('exempts only endpoints that take no address or username', () => {
    const exempt = new Set(entries().flatMap(([path, entry]) => (typeof entry === 'object' ? [path] : [])))
    const named = httpEndpoints()
      .filter(({ path }) => exempt.has(path))
      .flatMap(({ path, body, query }) =>
        [...fieldsOf(body), ...fieldsOf(query)]
          .filter((field) => IDENTIFIER_FIELDS.has(field))
          .map((field) => `${path} ${field}`),
      )
    expect(
      named,
      'These take an account identifier without a session: in src/lib/auth-endpoint-policy.ts mark them `turnstile` ' +
        '(or `session`, with a check that refuses a request without one) instead of exempt',
    ).toEqual([])
  })

  it('answers a `session` endpoint only with a session', async () => {
    const answered: string[] = []
    for (const path of pathsWith('session')) {
      // A request Better Auth's validation accepts, so that only the missing session can refuse it
      const { method, body, query } = endpointAt(path)
      const response = await call(method, path, { body: sample(body), query: sample(query) })
      if (response.status !== 401) answered.push(`${path} answered ${response.status} without a session`)
    }
    expect(
      answered,
      'Refuse a request without a session on these, or give them the protection they have in ' +
        'src/lib/auth-endpoint-policy.ts',
    ).toEqual([])
  })

  /** A request about `email` to a Turnstile-checked endpoint, with `captcha` where that endpoint reads its token */
  const TURNSTILE_PROBES = {
    turnstile: (path: string, email: string, captcha: string | undefined) => {
      const { method, body } = endpointAt(path)
      return call(method, path, {
        body: { ...(sample(body) as object), email, password: 'password123', name: 'Probe' },
        captcha,
      })
    },
    // passkey-sign-up.ts: the address and the token travel in the challenge request's `context`
    'turnstile-in-context': (path: string, email: string, captcha: string | undefined) =>
      call('GET', path, { query: { context: JSON.stringify({ email, ...(captcha ? { captcha } : {}) }) } }),
  }

  it('checks Turnstile before a `turnstile` endpoint says anything about the address', async () => {
    await accountFor('taken@example.com')
    for (const [policy, probe] of Object.entries(TURNSTILE_PROBES)) {
      for (const path of pathsWith(policy as keyof typeof TURNSTILE_PROBES)) {
        for (const captcha of [undefined, 'rejected-token']) {
          const answers = await Promise.all(
            ['taken@example.com', 'free@example.com'].map(async (email) => {
              const response = await probe(path, email, captcha)
              return { status: response.status, body: await response.text() }
            }),
          )
          const label = `${path} ${captcha ? 'with a rejected token' : 'without a token'}`
          expect(answers[0], `${label}: a taken and a free address must get the same answer`).toEqual(answers[1])
          // And that answer is the Turnstile check's own refusal
          expect(JSON.parse(answers[0]!.body), label).toMatchObject({
            code: captcha ? 'VERIFICATION_FAILED' : 'MISSING_RESPONSE',
          })
        }
      }
    }
  })

  /** A working link for each `mailed-link-owner-session` endpoint, made for `user` */
  const MAILED_LINKS: Partial<
    Record<AuthEndpointPath, (user: { id: string; email: string }) => Promise<Record<string, string>>>
  > = {
    '/verify-email': async (user) => {
      const { secret } = await auth.$context
      const token = await createEmailVerificationToken(secret, user.email, undefined, 3600, { userId: user.id })
      return { token }
    },
    '/delete-user/callback': async (user) => {
      const { internalAdapter } = await auth.$context
      const token = randomUUID()
      await internalAdapter.createVerificationValue({
        identifier: `delete-account-${token}`,
        value: user.id,
        expiresAt: new Date(Date.now() + 3600_000),
      })
      return { token }
    },
  }

  const stateOf = async (id: string) =>
    (await pool.query<{ email_verified: boolean }>('SELECT email_verified FROM "user" WHERE id = $1', [id])).rows[0]

  it('lets a mailed link change an account only for a visitor signed in to it', async () => {
    for (const path of pathsWith('mailed-link-owner-session')) {
      const link = MAILED_LINKS[path]
      expect(link, `Add a link for ${path} to MAILED_LINKS in src/test/auth-endpoint-policy.test.ts`).toBeDefined()
      await cleanDatabase()
      const owner = await accountFor(`owner-${randomUUID()}@example.com`)
      const stranger = await accountFor(`stranger-${randomUUID()}@example.com`)
      const before = await stateOf(owner.id)
      for (const [who, cookie] of [
        ['nobody', undefined],
        ['another account', stranger.cookie],
      ] as const) {
        const response = await call('GET', path, { query: await link!(owner), cookie })
        expect(response.status, `${path} opened by ${who}`).toBeGreaterThanOrEqual(400)
        expect(await stateOf(owner.id), `${path} opened by ${who} changed the account`).toEqual(before)
      }
      // The same link works for its own account, so the refusals above were about the session
      const response = await call('GET', path, { query: await link!(owner), cookie: owner.cookie })
      expect(response.status, `${path} opened by its account`).toBeLessThan(400)
      expect(await stateOf(owner.id), `${path} opened by its account`).not.toEqual(before)
    }
  })
})