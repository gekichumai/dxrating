// Runs a real Sentry SDK (the package's Node build, which vitest resolves; the client and the browser build share
// @sentry/core's event pipeline) with the app's scrub options, console breadcrumbs and Dedupe, as the browser has them,
// and checks every event it would send for a failed maimai NET import.
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import * as Sentry from '@sentry/tanstackstart-react'
import { render, screen } from '@testing-library/react'
import { createElement, Fragment } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { sentryScrubOptions } from '@/lib/sentryScrub'
import { attachTelemetrySdk, resetTelemetryForTests } from '@/lib/telemetry'
import { ImportAlreadyRunningError } from '@/models/scores/cloudImports'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import type { ImportProgress, WebScoreRepository } from '@/models/scores/ScoreRepository'
import { importFromNETRecords } from '../importFromNETRecords'
import { netImportProgress } from '../netImportProgressStore'

const catalog = getSongCatalog(catalogSnapshot, VersionEnum.PRiSMPLUS)
const CREDENTIALS = { region: 'intl' as const, username: 'player-1234', password: 'synthetic-password' }

interface SentEvent {
  exception?: { values?: { type?: string; value?: string; stacktrace?: { frames?: unknown[] } }[] }
  fingerprint?: string[]
  tags?: Record<string, unknown>
  contexts?: Record<string, unknown>
  breadcrumbs?: { category?: string; message?: string }[]
}

/** Every envelope the SDK hands its transport, serialized */
const envelopes: string[] = []
/** The events among them */
let events: SentEvent[] = []

beforeAll(() => {
  Sentry.init({
    dsn: 'https://public@o0.ingest.sentry.io/0',
    defaultIntegrations: false,
    integrations: [Sentry.consoleIntegration(), Sentry.dedupeIntegration()],
    transport: () => ({
      send: async (envelope: readonly [unknown, readonly (readonly [unknown, unknown])[]]) => {
        envelopes.push(JSON.stringify(envelope))
        for (const [header, item] of envelope[1]) {
          if ((header as { type?: string }).type === 'event') events.push(item as SentEvent)
        }
        return {}
      },
      flush: async () => true,
    }),
    ...sentryScrubOptions,
  })
})

afterAll(async () => {
  await Sentry.close(2000)
})

beforeEach(() => {
  envelopes.length = 0
  events = []
  attachTelemetrySdk({ metrics: Sentry.metrics, logger: Sentry.logger, captureException: Sentry.captureException })
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  netImportProgress.update(null)
  resetTelemetryForTests()
})

const importOnce = async (repository: WebScoreRepository = new LocalScoreRepository(null)) => {
  await importFromNETRecords(catalog, repository, 'merge', undefined, CREDENTIALS)
  await Sentry.flush(2000)
}

/** A PostHog client that records what it is sent; `resetAnalyticsForTests` detaches it */
const captureAnalytics = () => {
  const capture = vi.fn()
  attachAnalyticsClient({
    capture,
    get_property: () => undefined,
    identify: vi.fn(),
    register: vi.fn(),
    reset: vi.fn(),
  } as unknown as AnalyticsClient)
  return capture
}

const failedProperties = (capture: ReturnType<typeof vi.fn>) =>
  capture.mock.calls.find(([name]) => name === 'rating_import_failed')?.[1] as Record<string, unknown>

describe('the Sentry event of a maimai NET import failure without a code', () => {
  it('is one TypeError issue with its frames and tags, and no message, credentials or console text', async () => {
    // Before the import, as its normalization warnings would be
    console.warn('[importFromNETRecords] synthetic chart title 100.5000%')
    vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Failed to fetch player-1234'))

    await importOnce()

    expect(events).toHaveLength(1)
    const [event] = events as [SentEvent]
    expect(event.fingerprint).toEqual(['net-import-unclassified'])
    expect(event.tags).toEqual({
      error_kind: 'TypeError',
      trigger: 'manual',
      region: 'intl',
      mode: 'merge',
      step: 'fetch',
      fetch_target: 'fetch-net-records',
      fetch_phase: 'connect',
      error_code: 'network_error',
      stream_last_step: 'none',
      stream_events_received: 0,
      stack_origin: 'thrown',
    })
    expect(event.contexts?.net_import_stream).toEqual({
      stream_events_received: 0,
      stream_last_step: 'none',
      elapsed_ms: expect.any(Number),
    })
    expect(event.exception?.values).toEqual([
      expect.objectContaining({ type: 'TypeError', value: 'TypeError', stacktrace: expect.anything() }),
    ])
    expect(event.exception!.values![0]!.stacktrace!.frames!.length).toBeGreaterThan(0)
    expect(event.breadcrumbs?.some((breadcrumb) => breadcrumb.category === 'console') ?? false).toBe(false)
    const sent = envelopes.join('\n')
    for (const secret of ['Failed to fetch', 'player-1234', 'synthetic-password', 'synthetic chart title']) {
      expect(sent).not.toContain(secret)
    }
  })

  it("keeps frames for a rejected fetch whose stack has none, as Chrome's has, and says they are the catch site", async () => {
    const failure = new TypeError('Failed to fetch player-1234')
    failure.stack = 'TypeError: Failed to fetch player-1234'
    vi.spyOn(window, 'fetch').mockRejectedValue(failure)

    await importOnce()

    expect(events).toHaveLength(1)
    const [event] = events as [SentEvent]
    expect(event.tags).toMatchObject({ stack_origin: 'catch_site', fetch_target: 'fetch-net-records' })
    expect(event.exception!.values![0]!.stacktrace!.frames!.length).toBeGreaterThan(0)
    expect(envelopes.join('\n')).not.toContain('player-1234')
  })

  it('names the stream phase when the route answered and the stream then broke', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('event: progress\ndata: {"state":"ready"}\n\n'))
        controller.error(new TypeError('network error'))
      },
    })
    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    )

    await importOnce()

    expect(events).toHaveLength(1)
    expect(events[0]!.tags).toMatchObject({
      fetch_phase: 'stream',
      error_code: 'network_error',
      stream_last_step: 'ready',
      stream_events_received: 1,
    })
  })

  it('tags a cloud import that never got an answer network_error, as PostHog reports it', async () => {
    const capture = captureAnalytics()
    const repository = {
      kind: 'cloud',
      serverImportsEnabled: true,
      // oxlint-disable-next-line require-yield -- the request got no answer
      async *runServerImport(): AsyncGenerator<ImportProgress> {
        throw new TypeError('Failed to fetch player-1234')
      },
    } as unknown as WebScoreRepository

    try {
      await importOnce(repository)
    } finally {
      resetAnalyticsForTests()
    }

    expect(events).toHaveLength(1)
    expect(events[0]!.tags).toMatchObject({
      step: 'server_import',
      fetch_target: 'cloud-import',
      fetch_phase: 'connect',
      error_code: 'network_error',
      error_kind: 'TypeError',
    })
    expect(failedProperties(capture)).toMatchObject({
      error_code: 'network_error',
      error_kind: 'TypeError',
      fetch_phase: 'connect',
    })
    expect(envelopes.join('\n')).not.toContain('player-1234')
  })

  it("tags an error status the response phase with the same error_code as PostHog's", async () => {
    const capture = captureAnalytics()
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response('Invalid parameters', { status: 400 }))

    try {
      await importOnce()
    } finally {
      resetAnalyticsForTests()
    }

    expect(events).toHaveLength(1)
    const shared = {
      error_kind: 'CloudImportHttpError',
      error_status: 400,
      fetch_phase: 'response',
      error_code: 'unknown',
    }
    expect(events[0]!.tags).toMatchObject(shared)
    expect(failedProperties(capture)).toMatchObject(shared)
  })

  it('keeps the console breadcrumbs of other events (the probe is live)', async () => {
    console.warn('synthetic console probe')
    Sentry.captureException(new Error('synthetic other failure'))
    await Sentry.flush(2000)

    expect(events).toHaveLength(1)
    expect(JSON.stringify(events[0]!.breadcrumbs)).toContain('synthetic console probe')
  })

  it('names the status in the value, so a 502 after a 503 is not dropped as a repeat', async () => {
    vi.spyOn(window, 'fetch')
      .mockResolvedValueOnce(new Response('upstream down for player-1234', { status: 503 }))
      .mockResolvedValueOnce(new Response('bad gateway for player-1234', { status: 502 }))
      .mockResolvedValueOnce(new Response('bad gateway for player-1234', { status: 502 }))

    await importOnce()
    await importOnce()
    await importOnce()

    // The third is the same as the second, which Dedupe drops: it is on
    expect(events.map((event) => [event.exception?.values?.[0]?.value, event.tags?.error_status])).toEqual([
      ['CloudImportHttpError 503', 503],
      ['CloudImportHttpError 502', 502],
    ])
    expect(envelopes.join('\n')).not.toContain('player-1234')
  })

  it('sends no line of an answer body that looks like a frame, and the toast still shows the body', async () => {
    const body = 'upstream down for player-1234\n    at player-1234 (https://dxrating.net/secret:1:2)'
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response(body, { status: 503 }))

    await importOnce()

    expect(events).toHaveLength(1)
    expect(envelopes.join('\n')).not.toContain('player-1234')
    const snapshot = netImportProgress.getSnapshot()
    expect(snapshot?.status).toBe('error')
    render(createElement(Fragment, null, snapshot?.message))
    expect(screen.getByText((_, element) => element?.tagName === 'DIV' && element.textContent === body)).toBeTruthy()
  })

  it('still shows the error when the report itself throws', async () => {
    const failure = new TypeError('Failed to fetch')
    Object.defineProperty(failure, 'stack', {
      get() {
        throw new Error('stack unavailable')
      },
    })
    vi.spyOn(window, 'fetch').mockRejectedValue(failure)

    await importOnce()

    expect(netImportProgress.getSnapshot()?.status).toBe('error')
    expect(events).toEqual([])
  })

  it('is not sent for a failure maimai NET gave a code for', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(`event: error\ndata: ${JSON.stringify({ code: 'NET_MAINTENANCE', error: 'maintenance' })}\n\n`, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    )

    await importOnce()

    expect(netImportProgress.getSnapshot()?.status).toBe('error')
    expect(events).toEqual([])
  })

  it('is not sent for a second import started while one runs on the server', async () => {
    const repository = {
      kind: 'cloud',
      serverImportsEnabled: true,
      // oxlint-disable-next-line require-yield -- the server refuses before any progress
      async *runServerImport(): AsyncGenerator<ImportProgress> {
        throw new ImportAlreadyRunningError(null)
      },
    } as unknown as WebScoreRepository

    await importOnce(repository)

    expect(netImportProgress.getSnapshot()?.status).toBe('error')
    expect(events).toEqual([])
  })
})