// The catalog publication alarm (gekichumai/meta#99): the producer stopped publishing on 2026-11-27 and nothing said so
// for six days, so the backend now reports to Sentry when the newest publication is older than 26 hours.
import { it as effectIt } from '@effect/vitest'
import { Data, Duration, Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const { captureException } = vi.hoisted(() => ({ captureException: vi.fn() }))
vi.mock('@sentry/node', async (importOriginal) => {
  const original = await importOriginal<typeof import('@sentry/node')>()
  return { ...original, captureException }
})

import {
  CATALOG_FRESHNESS_CHECK_INTERVAL,
  CATALOG_FRESHNESS_INITIAL_DELAY,
  CATALOG_MAX_AGE,
  catalogFreshness,
  CatalogStaleError,
  readCatalogPublishedAt,
  reportCatalogStale,
  watchCatalogFreshness,
} from '../services/catalog-freshness'
import { appRuntime } from '../runtime'

const HOUR_MS = 3_600_000
const PUBLISHED = new Date('2026-11-27T00:21:25.000Z')
const after = (ms: number) => new Date(PUBLISHED.getTime() + ms)

class ReadError extends Data.TaggedError('ReadError')<{}> {}

describe('catalog freshness', () => {
  it('is fresh up to 26 hours after the publication', () => {
    expect(Duration.toMillis(CATALOG_MAX_AGE)).toBe(26 * HOUR_MS)
    expect(catalogFreshness(PUBLISHED, after(HOUR_MS)).status).toBe('fresh')
    expect(catalogFreshness(PUBLISHED, after(26 * HOUR_MS)).status).toBe('fresh')
  })

  it('is stale once the publication is older than 26 hours, with the age in the error', () => {
    const freshness = catalogFreshness(PUBLISHED, after(26 * HOUR_MS + 60_000))
    expect(freshness.status).toBe('stale')
    if (freshness.status !== 'stale') return
    expect(freshness.error).toBeInstanceOf(CatalogStaleError)
    expect(freshness.error.channel).toBe('production-v1')
    expect(freshness.error.publishedAt).toEqual(PUBLISHED)
    expect(freshness.error.ageHours).toBe(26)
    expect(freshness.error.message).toBe(
      'The production-v1 catalog was last published 26 h ago (2026-11-27T00:21:25.000Z), more than 26 h',
    )
  })

  it('is stale when the channel has never been published', () => {
    const freshness = catalogFreshness(undefined, PUBLISHED)
    expect(freshness.status).toBe('stale')
    if (freshness.status !== 'stale') return
    expect(freshness.error.message).toBe('The production-v1 catalog has no publication')
  })
})

describe('catalog freshness watcher', () => {
  effectIt.effect('reports every hourly check from the 26th hour until the producer publishes again', () =>
    Effect.gen(function* () {
      // The fake clock starts at the epoch; the publication is right then
      let publishedAt: Date | undefined = new Date(0)
      const stale: CatalogStaleError[] = []
      const fiber = yield* Effect.forkChild(
        watchCatalogFreshness({
          readPublishedAt: Effect.sync(() => publishedAt),
          reportStale: (error) => Effect.sync(() => void stale.push(error)),
          reportReadError: () => Effect.die('no read fails here'),
        }),
      )
      // Checks at 0:02, 1:02, …, 25:02 see a publication at most 25 h old
      yield* TestClock.adjust(CATALOG_FRESHNESS_INITIAL_DELAY)
      for (let hour = 1; hour <= 25; hour++) yield* TestClock.adjust(CATALOG_FRESHNESS_CHECK_INTERVAL)
      expect(stale).toEqual([])
      // 26:02 is past the limit, and so is every hour after it
      yield* TestClock.adjust(CATALOG_FRESHNESS_CHECK_INTERVAL)
      expect(stale).toHaveLength(1)
      expect(stale[0]!.ageHours).toBe(26)
      yield* TestClock.adjust(CATALOG_FRESHNESS_CHECK_INTERVAL)
      expect(stale).toHaveLength(2)
      expect(stale[1]!.ageHours).toBe(27)
      // A new publication silences it
      publishedAt = new Date(27 * HOUR_MS + 30 * 60_000)
      yield* TestClock.adjust(CATALOG_FRESHNESS_CHECK_INTERVAL)
      yield* TestClock.adjust(CATALOG_FRESHNESS_CHECK_INTERVAL)
      expect(stale).toHaveLength(2)
      yield* Fiber.interrupt(fiber)
    }),
  )

  effectIt.effect('reports a failing read once per streak and keeps checking', () =>
    Effect.gen(function* () {
      const reads: Array<'fail' | Date> = ['fail', 'fail', 'fail', new Date(0), 'fail']
      const readErrors: unknown[] = []
      const fiber = yield* Effect.forkChild(
        watchCatalogFreshness({
          readPublishedAt: Effect.suspend(() => {
            const next = reads.shift()
            return next === 'fail' ? Effect.fail(new ReadError()) : Effect.succeed(next)
          }),
          reportStale: () => Effect.die('the publication is fresh'),
          reportReadError: (error) => Effect.sync(() => void readErrors.push(error)),
        }),
      )
      yield* TestClock.adjust(CATALOG_FRESHNESS_INITIAL_DELAY)
      for (let check = 1; check < 5; check++) yield* TestClock.adjust(CATALOG_FRESHNESS_CHECK_INTERVAL)
      expect(reads).toEqual([])
      // Three failures in a row are one report; the failure after a good read starts a new streak
      expect(readErrors).toHaveLength(2)
      expect(readErrors[0]).toBeInstanceOf(ReadError)
      yield* Fiber.interrupt(fiber)
    }),
  )
})

describe('catalog stale report', () => {
  beforeEach(() => captureException.mockReset())

  it('is a Sentry error grouped by channel, whatever the age in the message', async () => {
    const freshness = catalogFreshness(PUBLISHED, after(30 * HOUR_MS))
    if (freshness.status !== 'stale') throw new Error('expected a stale catalog')
    await Effect.runPromise(reportCatalogStale(freshness.error))
    expect(captureException).toHaveBeenCalledTimes(1)
    const [error, context] = captureException.mock.calls[0]!
    expect(error).toBe(freshness.error)
    expect(context).toMatchObject({
      level: 'error',
      fingerprint: ['catalog-stale', 'production-v1'],
      tags: { component: 'catalog-freshness', 'catalog.channel': 'production-v1' },
      extra: { publishedAt: '2026-11-27T00:21:25.000Z', ageHours: 30 },
    })
  })
})

describe('catalog publication read', () => {
  let pool: pg.Pool

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
    await pool.query('DROP SCHEMA IF EXISTS dxdata CASCADE')
    // The producer's pointer table (dxdata-assembly-line migrations), reduced to what the alarm reads
    await pool.query(`
      CREATE SCHEMA dxdata;
      CREATE TABLE dxdata.catalog_publications (
        channel TEXT PRIMARY KEY,
        catalog_run_id BIGINT NOT NULL,
        published_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `)
  })
  afterAll(async () => {
    await pool.query('DROP SCHEMA IF EXISTS dxdata CASCADE')
    await pool.end()
  })

  it('is undefined before the first publication', async () => {
    await expect(appRuntime.runPromise(readCatalogPublishedAt)).resolves.toBeUndefined()
  })

  it("reads the production channel's published_at to the millisecond", async () => {
    await pool.query(
      `INSERT INTO dxdata.catalog_publications (channel, catalog_run_id, published_at) VALUES
         ('production-v1', 1746, '2026-11-27 00:21:25.056103+00'),
         ('staging', 1800, '2026-12-03 00:00:00+00')`,
    )
    await expect(appRuntime.runPromise(readCatalogPublishedAt)).resolves.toEqual(new Date('2026-11-27T00:21:25.056Z'))
  })
})