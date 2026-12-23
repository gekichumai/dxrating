import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import type { ImportProgress, ServerImportArgs, WebScoreRepository } from '@/models/scores/ScoreRepository'
import { importFromNETRecords } from '../importFromNETRecords'
import { netImportProgress } from '../netImportProgressStore'
import { netAutoImport, netCredentials } from '../netImportStorage'

// The real fetch-event-source runs: only the browser's fetch answers
const catalog = getSongCatalog(catalogSnapshot, VersionEnum.PRiSMPLUS)
const CREDENTIALS = { region: 'intl' as const, username: 'player-1234', password: 'synthetic' }

let capture: ReturnType<typeof vi.fn>

beforeEach(() => {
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
})

const failedEvents = () =>
  capture.mock.calls
    .filter(([event]) => event === 'rating_import_failed')
    .map(([, properties]) => properties as Record<string, unknown>)

const retriedEvents = () => capture.mock.calls.filter(([event]) => event === 'rating_import_retried')

const maintenanceAnswer = () =>
  new Response(`event: error\ndata: ${JSON.stringify({ code: 'NET_MAINTENANCE', error: 'maintenance' })}\n\n`, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })

/** The automatic import (saved credentials, no credentials passed), with the retry's wait run at once */
const importAutomatically = async (duringWait?: () => void) => {
  netCredentials.set(CREDENTIALS)
  netAutoImport.set('merge')
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  try {
    const run = importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge')
    await vi.advanceTimersByTimeAsync(0)
    duringWait?.()
    await vi.runAllTimersAsync()
    await run
  } finally {
    vi.useRealTimers()
  }
}

describe('the kind a failed maimai NET import reports', () => {
  it('reports a manual fetch that never got an answer as a network error of kind TypeError, once', async () => {
    const fetch = vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, CREDENTIALS)

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(failedEvents()).toEqual([
      expect.objectContaining({ error_code: 'network_error', error_kind: 'TypeError', trigger: 'manual' }),
    ])
    expect(failedEvents()[0]).not.toHaveProperty('error_status')
    expect(retriedEvents()).toEqual([])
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

describe('the automatic import after a request that got no answer', () => {
  it("tries once more, and reports the second attempt's own outcome", async () => {
    const fetch = vi
      .spyOn(window, 'fetch')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(maintenanceAnswer())

    await importAutomatically()

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(retriedEvents()).toEqual([
      ['rating_import_retried', expect.objectContaining({ reason: 'network_error', trigger: 'automatic' })],
    ])
    expect(failedEvents()).toEqual([expect.objectContaining({ error_code: 'net_maintenance', trigger: 'automatic' })])
  })

  it('tries only once more, and then reports a network error', async () => {
    const fetch = vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Load failed'))

    await importAutomatically()

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(retriedEvents()).toHaveLength(1)
    expect(failedEvents()).toEqual([expect.objectContaining({ error_code: 'network_error', error_kind: 'TypeError' })])
  })

  it('does not try again while the page is hidden', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const fetch = vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await importAutomatically()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(retriedEvents()).toEqual([])
    expect(failedEvents()).toEqual([expect.objectContaining({ error_code: 'network_error' })])
  })

  it('does not try again while the browser is offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const fetch = vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await importAutomatically()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(retriedEvents()).toEqual([])
  })

  it('does not try again after an HTTP answer', async () => {
    const fetch = vi.spyOn(window, 'fetch').mockResolvedValue(new Response('down', { status: 503 }))

    await importAutomatically()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(retriedEvents()).toEqual([])
    expect(failedEvents()).toEqual([expect.objectContaining({ error_code: 'unknown', error_status: 503 })])
  })

  it('does not try again when the page is hidden during the wait', async () => {
    const fetch = vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await importAutomatically(() => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    })

    expect(retriedEvents()).toEqual([])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(failedEvents()).toEqual([expect.objectContaining({ error_code: 'network_error' })])
  })

  it('does not try again when the stream broke after the route answered (the server already signed in)', async () => {
    const fetch = vi.spyOn(window, 'fetch').mockImplementation(async () => {
      // The first read delivers the progress event; the next one fails
      let reads = 0
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          reads += 1
          if (reads === 1) {
            controller.enqueue(new TextEncoder().encode('event: progress\ndata: {"state":"auth:succeeded"}\n\n'))
          } else {
            controller.error(new TypeError('network error'))
          }
        },
      })
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    })

    await importAutomatically()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(retriedEvents()).toEqual([])
    expect(failedEvents()).toEqual([expect.objectContaining({ error_code: 'network_error' })])
  })

  it('reports a message it cannot read as unknown, not a network error, and does not try again', async () => {
    const fetch = vi
      .spyOn(window, 'fetch')
      .mockResolvedValue(
        new Response('event: error\ndata: null\n\n', { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
      )

    await importAutomatically()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(retriedEvents()).toEqual([])
    expect(failedEvents()).toEqual([
      expect.objectContaining({ error_code: 'unknown', error_kind: 'RouteMessageError' }),
    ])
  })

  it('does not try again when the saved credentials were cleared during the wait', async () => {
    const fetch = vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await importAutomatically(() => netCredentials.remove())

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(retriedEvents()).toEqual([])
  })

  it("keeps the status and does not try again when a non-OK answer's body cannot be read", async () => {
    const response = new Response('down', { status: 503 })
    vi.spyOn(response, 'text').mockRejectedValue(new TypeError('network error'))
    const fetch = vi.spyOn(window, 'fetch').mockResolvedValue(response)

    await importAutomatically()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(retriedEvents()).toEqual([])
    expect(failedEvents()).toEqual([expect.objectContaining({ error_kind: 'CloudImportHttpError', error_status: 503 })])
  })

  it('fails instead of waiting forever when the stream ends without a result', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response('event: progress\ndata: {"state":"auth:succeeded"}\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    )

    await importAutomatically()

    expect(failedEvents()).toEqual([
      expect.objectContaining({ error_code: 'unknown', error_kind: 'RouteMessageError' }),
    ])
  })

  it('does not try again when the automatic import was turned off during the wait', async () => {
    const fetch = vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await importAutomatically(() => netAutoImport.set(false))

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(retriedEvents()).toEqual([])
  })
})
/**
 * A cloud save whose server import fails as the NET transport does: the route sends `frames` (told to the caller's
 * `onStreamEvent`, as `streamNetImport` tells them), then a TypeError. Its own `waiting` stage is no frame
 */
const cloudSaveFailingAfter = (frames: string[], runs: { count: number } = { count: 0 }) =>
  ({
    kind: 'cloud',
    serverImportsEnabled: true,
    async *runServerImport(_kind: 'maimai-net', args: ServerImportArgs['maimai-net']): AsyncGenerator<ImportProgress> {
      runs.count += 1
      for (const frame of frames) {
        args.onStreamEvent?.(frame)
        if (frame !== 'ready') yield { stage: frame, progress: 0.2 }
      }
      yield { stage: 'waiting', progress: 0.5 }
      throw new TypeError('The import stream closed early')
    },
  }) as unknown as WebScoreRepository

describe('the progress and phase a failed maimai NET request reports', () => {
  it('reports a cloud import that never got an answer as a connect-phase network error', async () => {
    await importFromNETRecords(catalog, cloudSaveFailingAfter([]), 'merge', undefined, CREDENTIALS)

    expect(failedEvents()).toEqual([
      expect.objectContaining({
        error_code: 'network_error',
        error_kind: 'TypeError',
        fetch_phase: 'connect',
        stream_events_received: 0,
        stream_last_step: 'none',
        elapsed_ms: expect.any(Number),
      }),
    ])
  })

  it('reports a cloud stream that opened and dropped before any progress as the stream phase', async () => {
    await importFromNETRecords(catalog, cloudSaveFailingAfter(['ready']), 'merge', undefined, CREDENTIALS)

    expect(failedEvents()).toEqual([
      expect.objectContaining({
        error_code: 'network_error',
        fetch_phase: 'stream',
        stream_events_received: 1,
        stream_last_step: 'ready',
      }),
    ])
  })

  it('does not send the automatic cloud import again: the repository already retries it with the same key', async () => {
    const runs = { count: 0 }
    netCredentials.set(CREDENTIALS)
    await importFromNETRecords(catalog, cloudSaveFailingAfter([], runs), 'merge')

    expect(runs.count).toBe(1)
    expect(retriedEvents()).toEqual([])
    expect(failedEvents()).toEqual([expect.objectContaining({ error_code: 'network_error', fetch_phase: 'connect' })])
  })

  it('reports how far a cloud import stream got before it broke', async () => {
    await importFromNETRecords(
      catalog,
      cloudSaveFailingAfter(['ready', 'auth:in-progress', 'auth:succeeded', 'fetch:recent:in-progress']),
      'merge',
      undefined,
      CREDENTIALS,
    )

    expect(failedEvents()).toEqual([
      expect.objectContaining({
        error_code: 'network_error',
        fetch_phase: 'stream',
        // The opening and three progress frames; the repository's `waiting` is not one
        stream_events_received: 4,
        stream_last_step: 'fetch:recent:in-progress',
      }),
    ])
  })

  it('reports how far a fetch-net-records stream got before it broke, and no upstream text', async () => {
    let reads = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads += 1
        if (reads === 1) {
          controller.enqueue(new TextEncoder().encode('event: progress\ndata: {"state":"auth:succeeded"}\n\n'))
        } else if (reads === 2) {
          controller.enqueue(new TextEncoder().encode('event: progress\ndata: {"state":"player-1234 says hi"}\n\n'))
        } else {
          controller.error(new TypeError('network error'))
        }
      },
    })
    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    )

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, CREDENTIALS)

    expect(failedEvents()).toEqual([
      expect.objectContaining({
        error_code: 'network_error',
        fetch_phase: 'stream',
        // `ready` when the stream opened, then the two progress events
        stream_events_received: 3,
        stream_last_step: 'unknown_state',
        elapsed_ms: expect.any(Number),
      }),
    ])
    expect(JSON.stringify(failedEvents())).not.toContain('player-1234')
  })

  it('reports an error status as the response phase, and the automatic import does not try again', async () => {
    const fetch = vi.spyOn(window, 'fetch').mockResolvedValue(new Response('Invalid parameters', { status: 400 }))

    await importAutomatically()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(retriedEvents()).toEqual([])
    expect(failedEvents()).toEqual([
      expect.objectContaining({
        error_code: 'unknown',
        error_kind: 'CloudImportHttpError',
        error_status: 400,
        fetch_phase: 'response',
        stream_events_received: 0,
        stream_last_step: 'none',
      }),
    ])
  })

  it("reports the retry's own progress and elapsed time after a connect failure", async () => {
    // A clock only the requests move: the first takes 5 s to fail, the retry 100 ms
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    vi.spyOn(window, 'fetch')
      .mockImplementationOnce(async () => {
        clock += 5000
        throw new TypeError('Failed to fetch')
      })
      .mockImplementationOnce(async () => {
        clock += 100
        throw new TypeError('Failed to fetch')
      })

    await importAutomatically()

    expect(retriedEvents()).toHaveLength(1)
    expect(failedEvents()).toEqual([
      expect.objectContaining({
        error_code: 'network_error',
        fetch_phase: 'connect',
        stream_events_received: 0,
        elapsed_ms: 100,
        duration_ms: 5100,
      }),
    ])
  })
})