import { Clock, Data, Duration, Effect, Schedule } from 'effect'
import { Database } from '../db/index'
import { reportBackgroundFailure } from '../lib/functions/sentry'

/**
 * dxdata-assembly-line publishes the catalog every hour, and every successful run moves `published_at` even when
 * nothing changed. A publication older than this means the producer has stopped: its scheduled task failed or was
 * disabled (Coolify disables a task after enough failed runs in a row, which is how the catalog went stale from
 * 2026-11-27 to 2026-12-03 without anyone noticing).
 */
export const CATALOG_MAX_AGE = Duration.hours(26)
/** How often the backend looks at the publication pointer */
export const CATALOG_FRESHNESS_CHECK_INTERVAL = Duration.hours(1)
/** The first check waits this long after startup, so a restart loop does not report on every boot */
export const CATALOG_FRESHNESS_INITIAL_DELAY = Duration.minutes(2)

const PRODUCTION_CHANNEL = 'production-v1'
const HOUR_MS = 60 * 60_000

/** The production catalog has not been published for longer than {@link CATALOG_MAX_AGE}, or never was */
export class CatalogStaleError extends Data.TaggedError('CatalogStaleError')<{
  readonly channel: string
  /** `undefined` when the channel has no publication at all */
  readonly publishedAt: Date | undefined
  readonly ageHours: number | undefined
  readonly maxAgeHours: number
}> {
  override get message() {
    return this.publishedAt === undefined
      ? `The ${this.channel} catalog has no publication`
      : `The ${this.channel} catalog was last published ${this.ageHours} h ago (${this.publishedAt.toISOString()}), more than ${this.maxAgeHours} h`
  }
}

export type CatalogFreshness =
  | { readonly status: 'fresh'; readonly ageMs: number }
  | { readonly status: 'stale'; readonly error: CatalogStaleError }

/** Whether a publication at `publishedAt` is still fresh at `now`: stale once it is strictly older than `maxAge` */
export const catalogFreshness = (
  publishedAt: Date | undefined,
  now: Date,
  maxAge: Duration.Input = CATALOG_MAX_AGE,
): CatalogFreshness => {
  const maxAgeMs = Duration.toMillis(maxAge)
  const maxAgeHours = Math.round((maxAgeMs / HOUR_MS) * 10) / 10
  if (publishedAt === undefined) {
    return {
      status: 'stale',
      error: new CatalogStaleError({ channel: PRODUCTION_CHANNEL, publishedAt, ageHours: undefined, maxAgeHours }),
    }
  }
  const ageMs = now.getTime() - publishedAt.getTime()
  if (ageMs <= maxAgeMs) return { status: 'fresh', ageMs }
  return {
    status: 'stale',
    error: new CatalogStaleError({
      channel: PRODUCTION_CHANNEL,
      publishedAt,
      ageHours: Math.round((ageMs / HOUR_MS) * 10) / 10,
      maxAgeHours,
    }),
  }
}

/** The production channel's `published_at`, or `undefined` when it has never been published */
export const readCatalogPublishedAt = Effect.gen(function* () {
  const database = yield* Database
  const { rows } = yield* database.raw<{ published_at_ms: number | string | null }>(
    'Catalog.readPublishedAt',
    `SELECT floor(extract(epoch FROM max(published_at)) * 1000)::float8 AS published_at_ms
       FROM dxdata.catalog_publications
      WHERE channel = $1`,
    [PRODUCTION_CHANNEL],
  )
  const value = rows[0]?.published_at_ms
  return value === null || value === undefined ? undefined : new Date(Number(value))
})

/**
 * Checks the publication pointer every {@link CATALOG_FRESHNESS_CHECK_INTERVAL} and hands every stale result to
 * `reportStale`, so the alert keeps firing hourly until the producer publishes again. A failed read (the database down)
 * is handed to `reportReadError` once per streak; the edge cache watcher already reports a database outage.
 */
export const watchCatalogFreshness = <E, R>(options: {
  readonly readPublishedAt: Effect.Effect<Date | undefined, E, R>
  readonly reportStale: (error: CatalogStaleError) => Effect.Effect<void>
  readonly reportReadError: (error: E) => Effect.Effect<void>
  readonly interval?: Duration.Input
  readonly initialDelay?: Duration.Input
  readonly maxAge?: Duration.Input
}) =>
  Effect.gen(function* () {
    let readFailing = false
    const check = Effect.gen(function* () {
      const publishedAt = yield* options.readPublishedAt
      readFailing = false
      const now = new Date(yield* Clock.currentTimeMillis)
      const freshness = catalogFreshness(publishedAt, now, options.maxAge)
      if (freshness.status === 'stale') yield* options.reportStale(freshness.error)
    }).pipe(
      Effect.catch((error: E) => {
        if (readFailing) return Effect.void
        readFailing = true
        return options.reportReadError(error)
      }),
    )
    yield* Effect.sleep(options.initialDelay ?? CATALOG_FRESHNESS_INITIAL_DELAY)
    yield* Effect.repeat(check, Schedule.spaced(options.interval ?? CATALOG_FRESHNESS_CHECK_INTERVAL))
  })

/**
 * Sends a stale catalog to Sentry as an error. Every event of the channel lands in one issue (the message carries the
 * age), so the issue alert fires once and the issue's event count shows how long it has lasted.
 */
export const reportCatalogStale = (error: CatalogStaleError) =>
  Effect.sync(() => {
    reportBackgroundFailure(error, {
      level: 'error',
      fingerprint: ['catalog-stale', error.channel],
      tags: { component: 'catalog-freshness', 'catalog.channel': error.channel },
      extra: { publishedAt: error.publishedAt?.toISOString() ?? null, ageHours: error.ageHours ?? null },
    })
  })

/** The alarm of the running application, started by `index.ts` */
export const catalogFreshnessLoop = watchCatalogFreshness({
  readPublishedAt: readCatalogPublishedAt,
  reportStale: reportCatalogStale,
  reportReadError: (error) =>
    Effect.sync(() => {
      reportBackgroundFailure(error, { tags: { component: 'catalog-freshness' } })
    }),
})