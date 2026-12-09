import * as bcrypt from 'bcrypt'
import { expo } from '@better-auth/expo'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { Database } from './db/index'
import { Context, Data, Effect, Layer } from 'effect'
import * as schema from './db/schema'
import * as authSchema from './db/auth-schema'
import { openAPI, oneTap, haveIBeenPwned, captcha, lastLoginMethod } from 'better-auth/plugins'
import { passkey } from '@better-auth/passkey'
import { AppConfig } from './config'
import { createAppleClientSecretGenerator } from './lib/apple-client-secret'
import { revokeOAuthGrants } from './lib/oauth-revocation'
import { passkeySignUp, requireFreshSessionToAddPasskey } from './lib/passkey-sign-up'
import { localizeAuthError } from './lib/auth-error-localization'
import { setPassword } from './lib/set-password'
import { TURNSTILE_PATHS } from './lib/auth-endpoint-policy'
import { emailVerificationHooks, emailVerificationUserFields } from './lib/email-verification-record'
import { createAuthMail } from './lib/auth-mail'
import { Mailer } from './services/mailer'
import { EmailVerificationProtocol } from './services/email-verification-protocol'
import { emailVerificationProtocol } from './lib/email-verification-protocol/plugin'
import { HttpClient } from './services/http-client'
import { revokeForDeletedUser as revokeDivingFishForDeletedUser } from './services/diving-fish/viewer'
import { revokeForDeletedUser as revokeKamaitachiForDeletedUser } from './services/kamaitachi/viewer'
import { revokeForDeletedUser as revokeMaishiftForDeletedUser } from './services/maishift/viewer'
import { SET_PASSWORD_AUTH_PATH } from '@gekichumai/api-contract'
import { and, eq } from 'drizzle-orm'
/**
 * Routes whose new password haveIBeenPwned checks: the plugin's default list and the endpoint where a
 * passkey or social account sets its first password, which the plugin can't know about.
 */
export const PWNED_PASSWORD_PATHS = [
  '/sign-up/email',
  '/change-password',
  '/reset-password',
  '/email-otp/reset-password',
  '/phone-number/reset-password',
  '/admin/create-user',
  '/admin/set-user-password',
  SET_PASSWORD_AUTH_PATH,
] as const

/**
 * The origins our sign-up form is served from, which an Email Verification Protocol token must be bound to (its
 * KB-JWT's `aud`): the web's (`FRONTEND_URL`), production's, and the Vite dev servers outside production
 */
export const emailVerificationAudiences = (config: typeof AppConfig.Service) => [
  ...new Set([
    new URL(config.frontendUrl).origin,
    'https://dxrating.net',
    ...(config.nodeEnv === 'production' ? [] : ['http://localhost:5173', 'http://localhost:5174']),
  ]),
]

class AuthenticationError extends Data.TaggedError('AuthenticationError')<{
  readonly operation: string
  readonly cause: unknown
}> {}

export const createAuth = (
  database: typeof Database.Service,
  config: typeof AppConfig.Service,
  mailer: typeof Mailer.Service,
  emailVerificationProtocolVerifier: typeof EmailVerificationProtocol.Service,
  httpClient?: typeof HttpClient.Service,
) => {
  // Verification and password reset mail (gekichumai/meta#80); all of it off while the mailer is
  const authMail = createAuthMail({ mailer, database, frontendUrl: config.frontendUrl })
  const crossSubDomainCookies = config.auth.cookieDomain
    ? { enabled: true as const, domain: config.auth.cookieDomain }
    : undefined

  const appleProvider = (() => {
    const { clientId, teamId, keyId, privateKeyBase64, appBundleIdentifier } = config.auth.apple
    const values = [clientId, teamId, keyId, privateKeyBase64]
    if (values.every((value) => !value)) return undefined
    if (values.some((value) => !value)) {
      throw new Error(
        'APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID, and APPLE_PRIVATE_KEY_B64 must be configured together',
      )
    }

    const generateClientSecret = createAppleClientSecretGenerator({
      clientId: clientId!,
      teamId: teamId!,
      keyId: keyId!,
      privateKeyBase64: privateKeyBase64!,
    })

    return {
      clientId: clientId!,
      appBundleIdentifier,
      get clientSecret() {
        return generateClientSecret()
      },
    }
  })()

  return betterAuth({
    database: drizzleAdapter(database.authDb, {
      provider: 'pg', // or "mysql", "sqlite"
      schema: {
        ...schema,
        ...authSchema,
      },
    }),
    secret: config.auth.secret,
    baseURL: config.auth.url,
    emailAndPassword: {
      enabled: true,
      ...authMail.passwordReset,
      password: {
        hash: (password) => bcrypt.hash(password, 10),
        verify: ({ hash, password }) => bcrypt.compare(password, hash),
      },
    },
    ...(authMail.emailVerification ? { emailVerification: authMail.emailVerification } : {}),
    rateLimit: {
      // Better Auth's defaults already hold /send-verification-email and /request-password-reset to 3 a minute per
      // address (and auth-mail.ts mails one address at most 3 times in 15 minutes); these also slow down guessing
      // tokens at the routes that take them
      customRules: {
        '/reset-password': { window: 60, max: 10 },
        '/verify-email': { window: 60, max: 10 },
      },
    },
    user: {
      // When and how the address was verified (gekichumai/meta#80); kept in step by `databaseHooks.user`
      additionalFields: emailVerificationUserFields,
      deleteUser: {
        enabled: true,
        beforeDelete: (user) =>
          // oxlint-disable-next-line no-restricted-properties -- Better Auth awaits this inside Authentication.handle, which runApp joins uninterruptibly
          Effect.runPromise(
            Effect.gen(function* () {
              const accounts = yield* database.query('Read linked OAuth accounts', (db) =>
                db
                  .select({
                    providerId: authSchema.account.providerId,
                    accessToken: authSchema.account.accessToken,
                    refreshToken: authSchema.account.refreshToken,
                  })
                  .from(authSchema.account)
                  .where(eq(authSchema.account.userId, user.id)),
              )

              const revocationIssues = yield* revokeOAuthGrants(accounts, {
                ...(appleProvider
                  ? {
                      apple: {
                        clientId: appleProvider.clientId,
                        clientSecret: () => appleProvider.clientSecret,
                      },
                    }
                  : {}),
                ...(config.auth.github.clientId && config.auth.github.clientSecret
                  ? {
                      github: {
                        clientId: config.auth.github.clientId,
                        clientSecret: config.auth.github.clientSecret,
                      },
                    }
                  : {}),
              })

              for (const issue of revocationIssues) {
                console.warn('OAuth grant revocation issue during account deletion', issue)
              }

              if (httpClient) {
                yield* revokeMaishiftForDeletedUser(user.id).pipe(
                  Effect.provideService(Database, database),
                  Effect.provideService(AppConfig, config),
                  Effect.provideService(HttpClient, httpClient),
                )
                yield* revokeDivingFishForDeletedUser(user.id).pipe(
                  Effect.provideService(Database, database),
                  Effect.provideService(AppConfig, config),
                  Effect.provideService(HttpClient, httpClient),
                )
              }
              yield* revokeKamaitachiForDeletedUser(user.id).pipe(Effect.provideService(Database, database))

              yield* database.query('Delete account verification records', (db) =>
                db.delete(authSchema.verification).where(eq(authSchema.verification.value, user.id)),
              )
            }),
          ),
      },
    },
    databaseHooks: {
      user: {
        ...emailVerificationHooks(database),
        delete: {
          after: () =>
            // oxlint-disable-next-line no-restricted-properties -- Better Auth awaits this inside Authentication.handle, which runApp joins uninterruptibly
            Effect.runPromise(database.wroteOutside([authSchema.user])),
        },
      },
    },
    advanced: {
      cookiePrefix: 'dxrating',
      ...(crossSubDomainCookies ? { crossSubDomainCookies } : {}),
      ipAddress: {
        ipAddressHeaders: ['cf-connecting-ip'],
      },
    },
    hooks: {
      before: requireFreshSessionToAddPasskey,
    },
    trustedOrigins: [
      'https://dxrating.net',
      'https://appleid.apple.com',
      'dxrating://',
      'http://localhost:5173',
      'http://localhost:5174',
      // Mailed links redirect here (auth-mail.ts); Better Auth checks every callback URL against this list
      new URL(config.frontendUrl).origin,
    ],
    socialProviders: {
      google: {
        clientId: config.auth.google.clientId!,
        clientSecret: config.auth.google.clientSecret!,
        enabled: !!config.auth.google.clientId && !!config.auth.google.clientSecret,
      },
      github: {
        clientId: config.auth.github.clientId!,
        clientSecret: config.auth.github.clientSecret!,
        enabled: !!config.auth.github.clientId && !!config.auth.github.clientSecret,
      },
      ...(appleProvider ? { apple: appleProvider } : {}),
    },
    plugins: [
      expo(),
      openAPI(),
      passkey({
        rpID: config.auth.passkey.rpID,
        rpName: 'DXRating',
        origin: config.auth.passkey.origin,
        registration: passkeySignUp({ turnstileSecretKey: config.auth.turnstile.secretKey }),
      }),
      oneTap(),
      // Before authMail: its after-hook on sign-up mails only an address this one didn't just verify
      emailVerificationProtocol({
        verifier: emailVerificationProtocolVerifier,
        database,
        audiences: emailVerificationAudiences(config),
      }),
      authMail.plugin,
      lastLoginMethod({
        cookieName: 'dxrating.last_used_login_method',
      }),
      setPassword({
        storeFirstPassword: ({ userId, id, password }) =>
          // oxlint-disable-next-line no-restricted-properties -- Better Auth awaits this inside Authentication.handle, which runApp joins uninterruptibly
          Effect.runPromise(
            Effect.tryPromise({
              try: () =>
                database.authDb.transaction(async (tx) => {
                  // Locks the user: a second request at the same time waits here, then finds this one's password
                  await tx
                    .select({ id: authSchema.user.id })
                    .from(authSchema.user)
                    .where(eq(authSchema.user.id, userId))
                    .for('update')
                  const [credential] = await tx
                    .select({ id: authSchema.account.id, password: authSchema.account.password })
                    .from(authSchema.account)
                    .where(and(eq(authSchema.account.userId, userId), eq(authSchema.account.providerId, 'credential')))
                    .limit(1)
                  if (credential?.password) return false
                  const updatedAt = new Date()
                  if (credential) {
                    await tx
                      .update(authSchema.account)
                      .set({ password, updatedAt })
                      .where(eq(authSchema.account.id, credential.id))
                  } else {
                    // The same row Better Auth's email sign-up makes: a credential account's ID is the user's
                    await tx
                      .insert(authSchema.account)
                      .values({ id, userId, providerId: 'credential', accountId: userId, password, updatedAt })
                  }
                  return true
                }),
              catch: (cause) => new AuthenticationError({ operation: 'Store first password', cause }),
            }),
          ),
      }),
      ...(config.nodeEnv !== 'test' ? [haveIBeenPwned({ paths: [...PWNED_PASSWORD_PATHS] })] : []),
      ...(config.auth.turnstile.secretKey
        ? [
            captcha({
              provider: 'cloudflare-turnstile',
              secretKey: config.auth.turnstile.secretKey,
              // The routes auth-endpoint-policy.ts marks `turnstile`, not the plugin's default list
              endpoints: [...TURNSTILE_PATHS],
            }),
          ]
        : []),
    ],
  })
}

export type BackendAuth = ReturnType<typeof createAuth>

export class Authentication extends Context.Service<
  Authentication,
  {
    readonly handle: (request: Request) => Effect.Effect<Response, AuthenticationError>
    readonly session: (
      headers: Headers,
    ) => Effect.Effect<Awaited<ReturnType<BackendAuth['api']['getSession']>>, AuthenticationError>
    /**
     * Better Auth's `session.freshAge` in seconds (0 turns the check off): a session created longer ago than this is
     * not fresh, and Better Auth answers its sensitive routes with `SESSION_NOT_FRESH`.
     */
    readonly freshAge: Effect.Effect<number, AuthenticationError>
  }
>()('dxrating/Authentication') {}

export const AuthenticationLive = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const database = yield* Database
    const config = yield* AppConfig
    const mailer = yield* Mailer
    const emailVerificationProtocolVerifier = yield* EmailVerificationProtocol
    const httpClient = yield* HttpClient
    const auth = yield* Effect.sync(() =>
      createAuth(database, config, mailer, emailVerificationProtocolVerifier, httpClient),
    )
    const normalizeUnlinkRequest = Effect.fn('Authentication.normalizeUnlinkRequest')(function* (request: Request) {
      if (request.method !== 'POST' || new URL(request.url).pathname !== '/api/auth/unlink-account') return request

      const body: unknown = yield* Effect.tryPromise({
        try: () => request.clone().json(),
        catch: () => undefined,
      }).pipe(Effect.catch(() => Effect.void))
      if (
        typeof body !== 'object' ||
        body === null ||
        !('providerId' in body) ||
        typeof body.providerId !== 'string' ||
        ('accountId' in body && typeof body.accountId !== 'string')
      ) {
        return request
      }
      const providerId = body.providerId
      const remoteAccountId = 'accountId' in body && typeof body.accountId === 'string' ? body.accountId : undefined

      // Better Auth 1.7 accepts its local account row ID. Older clients send a
      // provider and optional remote account ID; resolve only the caller's rows.
      const session = yield* Effect.tryPromise({
        try: () =>
          auth.api.getSession({
            headers: request.headers,
            query: { disableCookieCache: true, disableRefresh: true },
          }),
        catch: (cause) => new AuthenticationError({ operation: 'Read unlink account session', cause }),
      })
      const accounts = session
        ? yield* database.query('Resolve legacy linked account', (db) =>
            db
              .select({ id: authSchema.account.id })
              .from(authSchema.account)
              .where(
                and(
                  eq(authSchema.account.userId, session.user.id),
                  eq(authSchema.account.providerId, providerId),
                  remoteAccountId === undefined ? undefined : eq(authSchema.account.accountId, remoteAccountId),
                ),
              )
              .limit(1),
          )
        : []
      const headers = new Headers(request.headers)
      headers.delete('content-length')
      // A missing match still goes through Better Auth's session, origin,
      // account ownership, and last-account checks before it can mutate data.
      return new Request(request, { headers, body: JSON.stringify({ accountId: accounts[0]?.id ?? '' }) })
    })
    return {
      // Better Auth cannot cancel its database/hashing work. Keep it tracked until
      // it settles so shutdown never closes the pool under an active SDK call.
      handle: (request: Request) =>
        normalizeUnlinkRequest(request).pipe(
          Effect.flatMap((normalized) =>
            Effect.tryPromise({
              // Error messages in the page's language (Better Auth answers in English)
              try: async () => localizeAuthError(normalized.headers, await auth.handler(normalized)),
              catch: (cause) => new AuthenticationError({ operation: 'Handle authentication request', cause }),
            }),
          ),
          Effect.mapError((cause) =>
            cause instanceof AuthenticationError
              ? cause
              : new AuthenticationError({ operation: 'Normalize authentication request', cause }),
          ),
          Effect.uninterruptible,
        ),
      session: (headers: Headers) =>
        Effect.tryPromise({
          try: () => auth.api.getSession({ headers }),
          catch: (cause) => new AuthenticationError({ operation: 'Read authentication session', cause }),
        }).pipe(Effect.uninterruptible),
      freshAge: Effect.tryPromise({
        try: () => auth.$context,
        catch: (cause) => new AuthenticationError({ operation: 'Read authentication context', cause }),
      }).pipe(Effect.map((context) => context.sessionConfig.freshAge)),
    }
  }),
)