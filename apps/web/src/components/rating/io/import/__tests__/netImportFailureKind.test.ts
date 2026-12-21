import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { attachTelemetrySdk, resetTelemetryForTests, type TelemetrySdk } from '@/lib/telemetry'
import { ImportAlreadyRunningError } from '@/models/scores/cloudImports'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import type { ImportProgress, WebScoreRepository } from '@/models/scores/ScoreRepository'
import { importFromNETRecords } from '../importFromNETRecords'
import { netImportProgress } from '../netImportProgressStore'

// The real fetch-event-source runs: only the browser's fetch answers
const catalog = getSongCatalog(catalogSnapshot, VersionEnum.PRiSMPLUS)
const CREDENTIALS = { region: 'intl' as const, username: 'player-1234', password: 'synthetic' }

let capture: ReturnType<typeof vi.fn>
// The Sentry SDK the app's telemetry hands its calls to
let sentry: { captureException: ReturnType<typeof vi.fn>; metrics: Record<string, ReturnType<typeof vi.fn>> }

beforeEach(() => {
  sentry = { captureException: vi.fn(), metrics: { count: vi.fn(), distribution: vi.fn(), gauge: vi.fn() } }
  attachTelemetrySdk(sentry as unknown as TelemetrySdk)
  capture = vi.fn()
  attachAnalyticsClient({
    capture,
    get_property: () => undefined,
    identify: vi.fn(),
    register: vi.fn(),
    reset: vi.fn(),
  } as unknown as AnalyticsClient)
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  netImportProgress.update(null)
  resetAnalyticsForTests()
  resetTelemetryForTests()
})

const failedEvents = () =>
  capture.mock.calls
    .filter(([event]) => event === 'rating_import_failed')
    .map(([, properties]) => properties as Record<string, unknown>)

describe('the kind a failed maimai NET import reports', () => {
  it('reports a fetch that never got an answer as the TypeError it was, once', async () => {
    const fetch = vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, CREDENTIALS)

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(failedEvents()).toEqual([expect.objectContaining({ error_code: 'unknown', error_kind: 'TypeError' })])
    expect(failedEvents()[0]).not.toHaveProperty('error_status')
  })

  it('reports a non-OK answer with its status and without its text, and does not send the request again', async () => {
    const fetch = vi
      .spyOn(window, 'fetch')
      .mockResolvedValue(new Response('upstream down for player-1234', { status: 503 }))

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, CREDENTIALS)

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(failedEvents()).toEqual([
      expect.objectContaining({ error_code: 'unknown', error_kind: 'CloudImportHttpError', error_status: 503 }),
    ])
    expect(JSON.stringify(failedEvents())).not.toContain('player-1234')
  })
})
/** What reached Sentry as exceptions: the error, its fingerprint and tags, and everything serialized */
const sentryReports = () =>
  sentry.captureException.mock.calls.map(([error, context]) => ({
    error: error as Error,
    context: context as { fingerprint?: string[]; tags?: Record<string, unknown> },
    payload:
      JSON.stringify({
        name: (error as Error).name,
        message: (error as Error).message,
        stack: (error as Error).stack,
        context,
      }) + JSON.stringify(error, Object.getOwnPropertyNames(error)),
  }))

/** An SSE answer of one event, as the fetch-net-records route streams it */
const streamed = (event: string, data: unknown) =>
  new Response(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })

describe('the Sentry report of a maimai NET import failure without a code', () => {
  it('sends a failed fetch as one TypeError issue with its stack and tags, and without its message', async () => {
    const failure = new TypeError('Failed to fetch player-1234')
    vi.spyOn(window, 'fetch').mockRejectedValue(failure)

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, CREDENTIALS)

    const reports = sentryReports()
    expect(reports).toHaveLength(1)
    const [{ error, context, payload }] = reports as [(typeof reports)[number]]
    expect(context.fingerprint).toEqual(['net-import-unclassified'])
    expect(context.tags).toEqual({
      error_kind: 'TypeError',
      trigger: 'manual',
      region: 'intl',
      mode: 'merge',
      step: 'fetch',
    })
    expect(error.name).toBe('TypeError')
    expect(error.message).toBe('')
    // The original's frames, under a header that names the kind only
    const originalFrames = failure.stack!.split('\n').slice(1).join('\n')
    expect(error.stack).toBe(`TypeError\n${originalFrames}`)
    expect(payload).not.toContain('Failed to fetch')
    expect(payload).not.toContain('player-1234')
    expect(payload).not.toContain('synthetic')
  })

  it('tags a non-OK answer with its status', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response('upstream down for player-1234', { status: 503 }))

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, CREDENTIALS)

    expect(sentryReports()).toEqual([
      expect.objectContaining({
        context: expect.objectContaining({
          tags: expect.objectContaining({ error_kind: 'CloudImportHttpError', error_status: 503, step: 'fetch' }),
        }),
      }),
    ])
    expect(sentryReports()[0]!.payload).not.toContain('player-1234')
  })

  it('does not send a failure maimai NET gave a code for', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(streamed('error', { code: 'NET_MAINTENANCE', error: 'maintenance' }))

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, CREDENTIALS)

    expect(failedEvents()).toEqual([expect.objectContaining({ error_code: 'net_maintenance' })])
    expect(sentry.captureException).not.toHaveBeenCalled()
  })

  it('does not send a second import started while one runs on the server', async () => {
    const repository = {
      kind: 'cloud',
      serverImportsEnabled: true,
      // oxlint-disable-next-line require-yield -- the server refuses before any progress
      async *runServerImport(): AsyncGenerator<ImportProgress> {
        throw new ImportAlreadyRunningError(null)
      },
    } as unknown as WebScoreRepository

    await importFromNETRecords(catalog, repository, 'merge', undefined, CREDENTIALS)

    expect(failedEvents()).toEqual([expect.objectContaining({ error_kind: 'ImportAlreadyRunningError' })])
    expect(sentry.captureException).not.toHaveBeenCalled()
  })
})