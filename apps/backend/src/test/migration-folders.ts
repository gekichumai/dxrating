// The migration folders and which of them must ship a down.sql. No database: `pnpm test:completeness` runs the check
// on every change, and the round trip (migration-roundtrip.ts) reverts exactly these folders.
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'

export const migrationsDirectory = path.resolve(import.meta.dirname, '../../drizzle')

/** The oldest migration with a down.sql. Every migration from it on ships one. */
export const FIRST_REVERSIBLE_MIGRATION = '20261107203208_feature_flags'

export const migrationFolders = (directory = migrationsDirectory) =>
  readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

/** Folders whose down.sql must run, newest first: every folder from FIRST_REVERSIBLE_MIGRATION on. */
export const reversibleMigrations = (directory = migrationsDirectory) => {
  const reversible = migrationFolders(directory)
    .filter((folder) => folder >= FIRST_REVERSIBLE_MIGRATION)
    .reverse()
  const missing = reversible.filter((folder) => !existsSync(path.join(directory, folder, 'down.sql')))
  if (missing.length > 0) {
    throw new Error(
      `${missing.map((folder) => `apps/backend/drizzle/${folder}`).join(', ')} has no down.sql. ` +
        `Every migration since ${FIRST_REVERSIBLE_MIGRATION} ships a hand-written down.sql that undoes it and deletes ` +
        'its ledger row; write one next to migration.sql (see the earlier folders).',
    )
  }
  return reversible
}