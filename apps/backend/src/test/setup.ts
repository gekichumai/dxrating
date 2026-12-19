import { CLOUD_SAVE_EXPECTED_USER_HEADER } from '@gekichumai/api-contract'
// env.ts is loaded via vitest setupFiles before this file is imported,
// so process.env is already populated when config.ts parses.

import * as path from 'node:path'
import { serve } from '@hono/node-server'
import type { ServerType } from '@hono/node-server'
import { app } from '../app'
import { Database, pool as appPool } from '../db/index'
import * as authSchema from '../db/auth-schema'
import * as schema from '../db/schema'
import { appRuntime, shutdownApp } from '../runtime'
import { config } from '../config'
import { assertSafeTestDatabaseUrl } from './test-database-safety'
import pg from 'pg'
import { is } from 'drizzle-orm'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { PgTable } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'

// env.ts checked process.env; this checks what the app under test connects to, whatever the env files say.
assertSafeTestDatabaseUrl(config.databaseUrl)

const TEST_PORT = Number(process.env.PORT || 3001)
const BASE_URL = `http://localhost:${TEST_PORT}`

let server: ServerType | undefined

export function getBaseUrl() {
  return BASE_URL
}

export async function setupTestServer() {
  // 1. Create test database if it doesn't exist
  const adminPool = new pg.Pool({
    connectionString: process.env.DATABASE_URL!.replace('/dxrating_test', '/postgres'),
  })
  try {
    await adminPool.query('CREATE DATABASE dxrating_test')
  } catch (e: unknown) {
    if (!(e instanceof Error) || !e.message.includes('already exists')) throw e
  }
  await adminPool.end()

  // 2. Run migration SQL files
  const migrationsPool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  const migrationDir = path.resolve(__dirname, '../../drizzle')
  const migrations = readMigrationFiles({ migrationsFolder: migrationDir })

  for (const migration of migrations) {
    for (const stmt of migration.sql) {
      const trimmed = stmt.trim()
      if (trimmed) {
        try {
          await migrationsPool.query(trimmed)
        } catch (e: unknown) {
          if (e instanceof Error && (e.message.includes('already exists') || e.message.includes('duplicate key'))) {
            continue
          }
          throw e
        }
      }
    }
  }
  await migrationsPool.end()

  // 3. Start the server
  server = serve({ fetch: app.fetch, port: TEST_PORT })

  // 4. Wait for server to be ready
  await waitForServer()
}

async function waitForServer(retries = 30, delayMs = 200) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${BASE_URL}/health`)
      if (res.ok) return
    } catch {
      // server not ready yet
    }
    await new Promise((r) => setTimeout(r, delayMs))
  }
  throw new Error('Server did not start in time')
}

export async function teardownTestServer() {
  if (server) {
    await new Promise<void>((resolve, reject) => server!.close((error) => (error ? reject(error) : resolve())))
  }
  await shutdownApp()
  if (!appPool.ended) await appPool.end()
}

// --- Auth helpers ---

export async function signUp(email: string, password: string, name: string) {
  return fetch(`${BASE_URL}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name }),
  })
}

export async function signIn(email: string, password: string) {
  return fetch(`${BASE_URL}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
}

export function extractSessionCookie(res: Response): string {
  const setCookies = res.headers.getSetCookie?.() ?? []
  return setCookies
    .filter((c) => c.includes('dxrating'))
    .map((c) => c.split(';')[0])
    .join('; ')
}

/** The user each test session cookie signs in, so requests name their account as the web does */
const userIdByCookie = new Map<string, string>()

/** Requests with `cookie` send `X-DXRating-Expected-User: userId` from now on (cloud save writes require it) */
export function bindCookieToUser(cookie: string, userId: string) {
  userIdByCookie.set(cookie, userId)
}

/**
 * `fetch` with the session cookie. A cookie bound with {@link bindCookieToUser} also names its user in
 * `X-DXRating-Expected-User`, unless `init.headers` sets that header itself (an empty value sends none).
 */
export async function authenticatedFetch(url: string, cookie: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  const userId = userIdByCookie.get(cookie)
  if (!headers.has(CLOUD_SAVE_EXPECTED_USER_HEADER) && userId) headers.set(CLOUD_SAVE_EXPECTED_USER_HEADER, userId)
  else if (headers.get(CLOUD_SAVE_EXPECTED_USER_HEADER) === '') headers.delete(CLOUD_SAVE_EXPECTED_USER_HEADER)
  headers.set('Cookie', cookie)
  return fetch(url, { ...init, headers })
}

// --- DB cleanup helper ---

export async function cleanDatabase() {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  // Order matters due to foreign keys
  await pool.query('DELETE FROM arcade.geocoding_coordinate_invalidations')
  await pool.query('DELETE FROM arcade.geocoding_coordinate_decisions')
  await pool.query('DELETE FROM arcade.geocoding_observations')
  await pool.query('DELETE FROM arcade.installation_observations')
  await pool.query('DELETE FROM arcade.installations')
  await pool.query('DELETE FROM arcade.installation_identities')
  await pool.query('DELETE FROM arcade.venue_chain_decisions')
  await pool.query('DELETE FROM arcade.venue_matches')
  await pool.query('DELETE FROM arcade.venue_sources')
  await pool.query('DELETE FROM arcade.game_source_mappings')
  await pool.query('DELETE FROM arcade.venues')
  await pool.query('DELETE FROM arcade.chains')
  await pool.query('DELETE FROM arcade.games')
  await pool.query('DELETE FROM arcade.crawl_runs')
  await pool.query('DELETE FROM announcements')
  await pool.query('DELETE FROM app_update_policies')
  await pool.query('DELETE FROM tag_song_votes')
  await pool.query('DELETE FROM tag_songs')
  await pool.query('DELETE FROM tags')
  await pool.query('DELETE FROM tag_groups')
  await pool.query('DELETE FROM comments')
  await pool.query('DELETE FROM song_aliases')
  await pool.query('DELETE FROM lxns_oauth_states')
  await pool.query('DELETE FROM lxns_oauth_tokens')
  await pool.query('DELETE FROM score_mutations')
  await pool.query('DELETE FROM score_save_snapshots')
  await pool.query('DELETE FROM score_record_events')
  await pool.query('DELETE FROM score_records')
  await pool.query('DELETE FROM score_import_jobs')
  await pool.query('DELETE FROM score_playlogs')
  await pool.query('DELETE FROM personal_access_tokens')
  await pool.query('DELETE FROM score_saves')
  await pool.query('DELETE FROM feature_flag_overrides')
  await pool.query('DELETE FROM profiles')
  await pool.query('DELETE FROM passkey')
  await pool.query('DELETE FROM session')
  await pool.query('DELETE FROM account')
  await pool.query('DELETE FROM verification')
  await pool.query('DELETE FROM "user"')
  await pool.end()
  const tables = [...Object.values(schema), ...Object.values(authSchema)].filter((value) => is(value, PgTable))
  await appRuntime.runPromise(Effect.flatMap(Database, (database) => database.wroteOutside(tables)))
}