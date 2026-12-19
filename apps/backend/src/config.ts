import { existsSync, readFileSync } from 'node:fs'
import * as path from 'node:path'
import * as dotenv from 'dotenv'
import { z } from 'zod'
import { Context, Layer } from 'effect'

export type Environment = Readonly<Record<string, string | undefined>>

const readEnvFile = (file: string): Environment => (existsSync(file) ? dotenv.parse(readFileSync(file)) : {})

type EnvironmentFiles = { readonly local: Environment; readonly vault: Environment }

const readEnvironmentFiles = (processEnv: Environment, cwd: string): EnvironmentFiles => {
  const local = { ...readEnvFile(path.resolve(cwd, '.env')), ...readEnvFile(path.resolve(cwd, '.env.local')) }
  const vaultSecretPath = processEnv.VAULT_SECRET_PATH ?? local.VAULT_SECRET_PATH
  if (!vaultSecretPath) return { local, vault: {} }
  const vaultFile = path.resolve(cwd, vaultSecretPath)
  if (!existsSync(vaultFile)) throw new Error(`VAULT_SECRET_PATH names ${vaultFile}, which does not exist`)
  return { local, vault: readEnvFile(vaultFile) }
}

const mergeEnvironment = (files: EnvironmentFiles, processEnv: Environment): Environment => ({
  ...files.local,
  ...Object.fromEntries(Object.entries(processEnv).filter(([, value]) => value !== undefined)),
  ...files.vault,
})

/**
 * The backend's only env loader (gekichumai/dxrating#713). Precedence, lowest first:
 *
 * 1. `.env` in the working directory
 * 2. `.env.local` in the working directory
 * 3. the process environment, so a variable set on the command line always beats a file
 * 4. the file named by `VAULT_SECRET_PATH`, the one explicit override
 *
 * It never writes to process.env, under any NODE_ENV: read settings from `config`, and a variable outside the schema
 * from `currentEnvironment()`, never from process.env.
 */
export const resolveEnvironment = (processEnv: Environment = process.env, cwd = process.cwd()): Environment =>
  mergeEnvironment(readEnvironmentFiles(processEnv, cwd), processEnv)

const startupFiles = readEnvironmentFiles(process.env, process.cwd())

/**
 * The environment as it is now, with the precedence of `resolveEnvironment()`: the env files as read at startup under
 * the live process environment. For a variable outside the schema (build metadata, ASSETS_*, MCP_*, SENTRY_*) that
 * a test or the image may set; a setting in the schema comes from `config`.
 */
export const currentEnvironment = (): Environment => mergeEnvironment(startupFiles, process.env)

const emptyStringToUndefined = (value: unknown) => (value === '' ? undefined : value)
const optionalString = z.preprocess(emptyStringToUndefined, z.string().optional())
const optionalUrl = z.preprocess(emptyStringToUndefined, z.string().url().optional())

const envSchema = z.object({
  // === Core Application ===
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.string().default('3000').transform(Number),

  // === Database ===
  DATABASE_URL: z.string().url(),

  // === Authentication (BetterAuth) ===
  BETTER_AUTH_SECRET: z.string(),
  BETTER_AUTH_URL: z.string().url().default('http://localhost:3000'), // Adjust default if needed
  PASSKEY_RP_ID: optionalString,
  PASSKEY_ORIGIN: optionalUrl,
  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  GITHUB_CLIENT_ID: optionalString,
  GITHUB_CLIENT_SECRET: optionalString,
  APPLE_CLIENT_ID: optionalString,
  APPLE_TEAM_ID: optionalString,
  APPLE_KEY_ID: optionalString,
  APPLE_PRIVATE_KEY_B64: optionalString,
  APPLE_APP_BUNDLE_IDENTIFIER: z.string().default('net.dxrating.ios'),

  // Cloudflare Turnstile (CAPTCHA)
  TURNSTILE_SECRET_KEY: optionalString,

  // OpenAI moderation for chart comments (free endpoint). Unset: comments are stored unchecked
  OPENAI_API_KEY: optionalString,

  // LXNS OAuth (maimai.lxns.net)
  LXNS_CLIENT_ID: optionalString,
  LXNS_CLIENT_SECRET: optionalString,

  // maishift (maimai.shiftpsh.com)
  MAISHIFT_API_KEY: optionalString,
  MAISHIFT_CLIENT_ID: optionalString,

  // Diving-Fish OAuth (diving-fish.com)
  DIVING_FISH_CLIENT_ID: optionalString,
  DIVING_FISH_CLIENT_SECRET: optionalString,

  // Kamaitachi OAuth (kamai.tachi.ac)
  KAMAITACHI_CLIENT_ID: optionalString,
  KAMAITACHI_CLIENT_SECRET: optionalString,

  // Frontend URL (used for OAuth redirects)
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),

  // PostHog (for analytics API queries)
  POSTHOG_PROJECT_ID: optionalString,
  POSTHOG_API_KEY: optionalString,

  // === Apple Wallet player card (services/wallet/) ===
  // Base64 of PEM files: the Pass Type ID certificate and its private key. Either one unset turns the card off.
  WALLET_PASS_CERTIFICATE_B64: optionalString,
  WALLET_PASS_PRIVATE_KEY_B64: optionalString,

  // === Feature flags (cloud save) ===
  // `off` is the kill switch and overrides every per-user override.
  CLOUD_SAVE_MODE: z.preprocess(emptyStringToUndefined, z.enum(['off', 'allowlist', 'optin', 'on']).default('off')),
  // Comma-separated, case-insensitive emails that get cloud save while the mode is not `off`.
  CLOUD_SAVE_ALLOWLIST_EMAILS: optionalString,
  // Server-side imports write into cloud saves; off until they are explicitly enabled.
  SERVER_IMPORTS: z.preprocess(emptyStringToUndefined, z.enum(['on', 'off']).default('off')),
  // Cloudflare edge cache purge (services/edge-cache.ts); both unset disables it
  CLOUDFLARE_ZONE_ID: optionalString,
  CLOUDFLARE_CACHE_PURGE_TOKEN: optionalString,

  // === Daily chart puzzle (gekichumai/meta#144) ===
  // Default `off`: public launch requires explicit owner approval and an encrypted excerpt pool on R2.
  CHART_PUZZLE_ENABLED: z.preprocess(emptyStringToUndefined, z.enum(['on', 'off']).default('off')),
  // 32-byte AES-256-GCM key (64 hex chars or base64) to decrypt pool.v1.enc
  CHART_PUZZLE_POOL_KEY: optionalString,
  CHART_PUZZLE_POOL_URL: optionalUrl,
  CHART_PUZZLE_POOL_FILE: optionalString,

  // === Email (services/mailer.ts) ===
  // Resend API key; unset turns mail off (no verification mail, no password reset)
  RESEND_API_KEY: optionalString,
  // The sender of every message; its domain must be verified at Resend
  EMAIL_FROM: z.preprocess(emptyStringToUndefined, z.string().default('DXRating <no-reply@dxrating.net>')),
})

export type EmailSettings =
  | { readonly transport: 'resend'; readonly resendApiKey: string; readonly from: string }
  | { readonly transport: 'disabled'; readonly from: string }

export const resolveEmailSettings = (env: {
  RESEND_API_KEY?: string | undefined
  EMAIL_FROM: string
}): EmailSettings => {
  if (env.RESEND_API_KEY) return { transport: 'resend', resendApiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM }
  return { transport: 'disabled', from: env.EMAIL_FROM }
}

export const parseEmailAllowlist = (value: string | undefined): readonly string[] => [
  ...new Set(
    (value ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter((email) => email.length > 0),
  ),
]

export const deriveCrossSubDomainCookieDomain = ({
  authURL,
  frontendURL,
}: {
  authURL: string
  frontendURL: string
}) => {
  const authHost = new URL(authURL).hostname
  const frontendHost = new URL(frontendURL).hostname

  if (authHost === frontendHost || !authHost.endsWith(`.${frontendHost}`)) {
    return undefined
  }

  return frontendHost
}

const env = envSchema.parse(currentEnvironment())

export const config = {
  nodeEnv: env.NODE_ENV,
  openaiApiKey: env.OPENAI_API_KEY,
  port: env.PORT,
  databaseUrl: env.DATABASE_URL,
  auth: {
    secret: env.BETTER_AUTH_SECRET,
    url: env.BETTER_AUTH_URL,
    cookieDomain: deriveCrossSubDomainCookieDomain({
      authURL: env.BETTER_AUTH_URL,
      frontendURL: env.FRONTEND_URL,
    }),
    passkey: {
      rpID: env.PASSKEY_RP_ID,
      origin: env.PASSKEY_ORIGIN,
    },
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    },
    github: {
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
    },
    apple: {
      clientId: env.APPLE_CLIENT_ID,
      teamId: env.APPLE_TEAM_ID,
      keyId: env.APPLE_KEY_ID,
      privateKeyBase64: env.APPLE_PRIVATE_KEY_B64,
      appBundleIdentifier: env.APPLE_APP_BUNDLE_IDENTIFIER,
    },
    turnstile: {
      secretKey: env.TURNSTILE_SECRET_KEY,
    },
  },
  lxns: {
    clientId: env.LXNS_CLIENT_ID,
    clientSecret: env.LXNS_CLIENT_SECRET,
  },
  maishift: {
    apiKey: env.MAISHIFT_API_KEY,
    clientId: env.MAISHIFT_CLIENT_ID,
  },
  divingFish: {
    clientId: env.DIVING_FISH_CLIENT_ID,
    clientSecret: env.DIVING_FISH_CLIENT_SECRET,
  },
  kamaitachi: {
    clientId: env.KAMAITACHI_CLIENT_ID,
    clientSecret: env.KAMAITACHI_CLIENT_SECRET,
  },
  frontendUrl: env.FRONTEND_URL,
  posthog: {
    projectId: env.POSTHOG_PROJECT_ID,
    apiKey: env.POSTHOG_API_KEY,
  },
  walletPass:
    env.WALLET_PASS_CERTIFICATE_B64 && env.WALLET_PASS_PRIVATE_KEY_B64
      ? { certificateBase64: env.WALLET_PASS_CERTIFICATE_B64, privateKeyBase64: env.WALLET_PASS_PRIVATE_KEY_B64 }
      : undefined,
  featureFlags: {
    cloudSaveMode: env.CLOUD_SAVE_MODE,
    cloudSaveAllowlistEmails: parseEmailAllowlist(env.CLOUD_SAVE_ALLOWLIST_EMAILS),
    serverImports: env.SERVER_IMPORTS === 'on',
  },
  chartPuzzle: {
    enabled: env.CHART_PUZZLE_ENABLED === 'on',
    poolKey: env.CHART_PUZZLE_POOL_KEY,
    poolUrl: env.CHART_PUZZLE_POOL_URL ?? 'https://shama.dxrating.net/chart-puzzle/pool.v1.enc',
    poolFile: env.CHART_PUZZLE_POOL_FILE,
  },
  email: resolveEmailSettings(env),
  edgeCache:
    env.CLOUDFLARE_ZONE_ID && env.CLOUDFLARE_CACHE_PURGE_TOKEN
      ? { zoneId: env.CLOUDFLARE_ZONE_ID, token: env.CLOUDFLARE_CACHE_PURGE_TOKEN }
      : undefined,
} as const

export class AppConfig extends Context.Service<AppConfig, typeof config>()('dxrating/AppConfig') {}
export const AppConfigLive = Layer.succeed(AppConfig, config)