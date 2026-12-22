import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import { importFromNETRecords } from '../importFromNETRecords'
import { netImportProgress } from '../netImportProgressStore'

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