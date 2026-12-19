import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { assertSafeTestDatabaseUrl } from './test-database-safety'

export interface ScratchDatabase {
  readonly name: string
  readonly url: string
  /** Ended by withScratchDatabases; don't end it yourself */
  readonly pool: Pool
}

/**
 * Runs `run` with a function that creates throwaway databases on the server of `databaseUrl`, and drops each of them
 * afterwards, whatever `run` did.
 *
 * Pool.end() returns before its connections have closed (pg-pool 3.14 ends idle clients without waiting for them). A
 * `DROP DATABASE … WITH (FORCE)` right after it can kill a backend that is still closing; the FATAL 57P01 it sends then
 * reaches a client nobody listens to, and vitest fails the whole run on the uncaught exception even though every test
 * passed (five Backend CI runs from 2026-11-08 to 2026-12-04, all in cloud-save-schema.test.ts). A plain DROP DATABASE
 * waits up to five seconds for those connections to go, so a scratch database is only ever dropped that way, here.
 */
export const withScratchDatabases = async <T>(
  databaseUrl: string,
  prefix: string,
  run: (create: (kind: string) => Promise<ScratchDatabase>) => Promise<T>,
): Promise<T> => {
  assertSafeTestDatabaseUrl(databaseUrl)
  const adminUrl = new URL(databaseUrl)
  adminUrl.pathname = '/postgres'
  const admin = new Pool({ connectionString: adminUrl.toString(), max: 1 })
  const created: ScratchDatabase[] = []
  try {
    return await run(async (kind) => {
      const name = `${prefix}_${kind}_${randomUUID().replaceAll('-', '')}`
      await admin.query(`CREATE DATABASE "${name}"`)
      const url = new URL(databaseUrl)
      url.pathname = `/${name}`
      const database = { name, url: url.toString(), pool: new Pool({ connectionString: url.toString(), max: 1 }) }
      created.push(database)
      return database
    })
  } finally {
    try {
      await Promise.all(created.map(({ pool }) => pool.end()))
      for (const { name } of created) await admin.query(`DROP DATABASE IF EXISTS "${name}"`)
    } finally {
      await admin.end()
    }
  }
}