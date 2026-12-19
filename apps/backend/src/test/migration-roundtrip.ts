// Migration round trip: up -> every down.sql in reverse -> up.
//
// Each migration folder from FIRST_REVERSIBLE_MIGRATION on carries a
// hand-written down.sql that the Drizzle migrator never reads. This check
// proves, on throwaway databases next to the test database, that:
//   1. applying every down.sql (newest first) restores exactly the schema and
//      ledger of a database migrated only up to the folder before them;
//   2. migrating again afterwards rebuilds exactly the original schema.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Pool } from 'pg'
import { migrationFolders, migrationsDirectory, reversibleMigrations } from './migration-folders'
import { withScratchDatabases } from './scratch-database'

const backendDirectory = path.resolve(import.meta.dirname, '../..')
const migrateScript = path.join(backendDirectory, 'src/migrate.ts')

export interface RoundTripReport {
  readonly reverted: readonly string[]
}

const migrate = (url: string, cwd = backendDirectory) => {
  execFileSync(process.execPath, [migrateScript], {
    cwd,
    env: { ...process.env, DATABASE_URL: url },
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 30_000,
  })
}

/** Migrates with only the given folders, through a temporary copy of the migrations directory. */
const migrateWith = (url: string, folders: readonly string[]) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'dxrating-migrations-'))
  try {
    for (const folder of folders) {
      cpSync(path.join(migrationsDirectory, folder), path.join(directory, 'drizzle', folder), { recursive: true })
    }
    migrate(url, directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

/** A canonical description of every table, column, constraint and index outside the ledger schema. */
export const describeSchema = async (pool: Pool) => {
  const schemas = `n.nspname NOT IN ('pg_catalog', 'information_schema', 'drizzle') AND n.nspname NOT LIKE 'pg_toast%'`
  const [namespaces, columns, constraints, indexes, sequences] = await Promise.all([
    pool.query(`SELECT n.nspname FROM pg_namespace n WHERE ${schemas} ORDER BY 1`),
    pool.query(`
      SELECT n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull,
             pg_get_expr(d.adbin, d.adrelid) AS default
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE ${schemas} AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY 1, 2, 3`),
    pool.query(`
      SELECT n.nspname, c.relname, k.conname, pg_get_constraintdef(k.oid) AS definition
      FROM pg_constraint k
      JOIN pg_class c ON c.oid = k.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE ${schemas}
      ORDER BY 1, 2, 3`),
    pool.query(`
      SELECT n.nspname, i.tablename, i.indexname, i.indexdef
      FROM pg_indexes i JOIN pg_namespace n ON n.nspname = i.schemaname
      WHERE ${schemas}
      ORDER BY 1, 2, 3`),
    pool.query(`
      SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE ${schemas} AND c.relkind = 'S' ORDER BY 1, 2`),
  ])
  return {
    namespaces: namespaces.rows,
    columns: columns.rows,
    constraints: constraints.rows,
    indexes: indexes.rows,
    sequences: sequences.rows,
  }
}

const ledgerNames = (pool: Pool) =>
  pool
    .query<{ name: string }>('SELECT name FROM drizzle.__drizzle_migrations ORDER BY id')
    .then((result) => result.rows.map((row) => row.name))

const assertEqual = (label: string, actual: unknown, expected: unknown) => {
  const actualJson = JSON.stringify(actual, null, 2)
  const expectedJson = JSON.stringify(expected, null, 2)
  if (actualJson !== expectedJson) {
    throw new Error(`${label} differs.\nExpected:\n${expectedJson}\nActual:\n${actualJson}`)
  }
}

export const runMigrationRoundTrip = async (databaseUrl: string): Promise<RoundTripReport> => {
  const folders = migrationFolders()
  const reverted = reversibleMigrations()
  const baseFolders = folders.slice(0, folders.length - reverted.length)

  return withScratchDatabases(databaseUrl, 'dxrating_roundtrip', async (create) => {
    const base = await create('base')
    migrateWith(base.url, baseFolders)
    const baseSchema = await describeSchema(base.pool)
    const baseLedger = await ledgerNames(base.pool)

    const subject = await create('subject')
    migrate(subject.url)
    const upSchema = await describeSchema(subject.pool)
    const upLedger = await ledgerNames(subject.pool)
    assertEqual('Applied migrations', upLedger, folders)

    for (const folder of reverted) {
      await subject.pool.query(readFileSync(path.join(migrationsDirectory, folder, 'down.sql'), 'utf8'))
    }
    assertEqual('Schema after every down.sql', await describeSchema(subject.pool), baseSchema)
    assertEqual('Ledger after every down.sql', await ledgerNames(subject.pool), baseLedger)

    migrate(subject.url)
    assertEqual('Schema after migrating again', await describeSchema(subject.pool), upSchema)
    assertEqual('Ledger after migrating again', await ledgerNames(subject.pool), upLedger)
    return { reverted }
  })
}