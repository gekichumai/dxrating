// A node:test file (not vitest), so `pnpm test:completeness` runs it in a second without Postgres.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FIRST_REVERSIBLE_MIGRATION, reversibleMigrations } from './migration-folders.ts'

test('every migration since the feature flags ships a down.sql', () => {
  const reversible = reversibleMigrations()
  assert.equal(reversible.at(-1), FIRST_REVERSIBLE_MIGRATION)
})

test('a new migration without a down.sql is named', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'dxrating-migration-folders-'))
  try {
    for (const [folder, files] of [
      ['20261001000000_old', ['migration.sql']],
      [FIRST_REVERSIBLE_MIGRATION, ['migration.sql', 'down.sql']],
      ['20991231000000_new', ['migration.sql']],
    ] as const) {
      mkdirSync(path.join(directory, folder))
      for (const file of files) writeFileSync(path.join(directory, folder, file), '')
    }
    assert.throws(() => reversibleMigrations(directory), /apps\/backend\/drizzle\/20991231000000_new has no down\.sql/)
    rmSync(path.join(directory, '20991231000000_new'), { recursive: true })
    assert.deepEqual(reversibleMigrations(directory), [FIRST_REVERSIBLE_MIGRATION])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})