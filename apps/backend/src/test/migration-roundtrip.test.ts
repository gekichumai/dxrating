import { describe, expect, it } from 'vite-plus/test'
import { reversibleMigrations } from './migration-folders'
import { runMigrationRoundTrip } from './migration-roundtrip'

describe('migration round trip', () => {
  it('reverts every down.sql to the earlier schema and migrates back to the same schema', async () => {
    const report = await runMigrationRoundTrip(process.env.DATABASE_URL!)
    expect(report.reverted).toEqual(reversibleMigrations())
  }, 120_000)
})