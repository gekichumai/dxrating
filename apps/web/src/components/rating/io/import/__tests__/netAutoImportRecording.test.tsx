import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import { fetchEventSource } from '@microsoft/fetch-event-source'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import { importFromNETRecords } from '../importFromNETRecords'
import { netImportProgress } from '../netImportProgressStore'
import { netAutoImportFailures, netCredentials } from '../netImportStorage'

vi.mock('@microsoft/fetch-event-source', () => ({ fetchEventSource: vi.fn() }))

const catalog = getSongCatalog(catalogSnapshot, VersionEnum.PRiSMPLUS)
const SAVED = { region: 'intl' as const, username: 'synthetic', password: 'saved' }

/** The SSE route answers one event */
const netAnswers = (event: 'error' | 'data', data: unknown) =>
  vi.mocked(fetchEventSource).mockImplementationOnce(async (_url, options) => {
    await options.onopen?.(new Response(null, { status: 200 }))
    options.onmessage?.({ id: '', event, data: JSON.stringify(data) })
  })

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
  netCredentials.set(SAVED)
})

afterEach(() => {
  localStorage.clear()
  netImportProgress.update(null)
  resetAnalyticsForTests()
})

const eventsNamed = (name: string) =>
  capture.mock.calls.filter(([event]) => event === name).map(([, properties]) => properties as Record<string, unknown>)

describe('what an import tells the automatic import policy', () => {
  it('pauses after the saved password is rejected, and tags every event with the maimai NET region', async () => {
    netAnswers('error', { code: 'INVALID_CREDENTIALS', error: 'rejected' })

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge')

    expect(netAutoImportFailures.get()).toMatchObject({
      consecutiveFailures: 1,
      lastFailure: 'invalidCredentials',
      pausedForCredentials: true,
    })
    expect(eventsNamed('rating_import_started')).toEqual([
      expect.objectContaining({ trigger: 'automatic', region: 'intl' }),
    ])
    expect(eventsNamed('rating_import_failed')).toEqual([
      expect.objectContaining({ error_code: 'invalid_credentials', region: 'intl' }),
    ])
  })

  it('sends no request when the saved password was cleared before the import read it', async () => {
    vi.mocked(fetchEventSource).mockClear()
    netCredentials.set({ ...SAVED, password: '' })

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge')

    expect(fetchEventSource).not.toHaveBeenCalled()
    expect(eventsNamed('rating_import_failed')).toEqual([
      expect.objectContaining({ error_code: 'missing_credentials', trigger: 'automatic' }),
    ])
    expect(netAutoImportFailures.get()).toBeNull()
  })

  it('backs off after an unknown failure of the saved credentials, even from a manual import', async () => {
    netAnswers('error', { code: 'UNKNOWN_ERROR', error: 'maimai NET error page' })

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, SAVED)

    const state = netAutoImportFailures.get()
    expect(state).toMatchObject({ lastFailure: 'unavailable', pausedForCredentials: false })
    expect(state!.notBefore).toBeGreaterThan(Date.now())
  })

  it('leaves the record alone when someone imports with other credentials', async () => {
    netAnswers('error', { code: 'INVALID_CREDENTIALS', error: 'rejected' })

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, {
      region: 'jp',
      username: 'someone-else',
      password: 'typo',
    })

    expect(netAutoImportFailures.get()).toBeNull()
    expect(eventsNamed('rating_import_failed')).toEqual([expect.objectContaining({ region: 'jp' })])
  })

  it('clears the record after a success', async () => {
    netAnswers('error', { code: 'NET_MAINTENANCE', error: 'maintenance' })
    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge')
    expect(netAutoImportFailures.get()).not.toBeNull()

    netAnswers('data', { music: [], recent: [] })
    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge')

    expect(netAutoImportFailures.get()).toBeNull()
    expect(eventsNamed('rating_import_succeeded')).toEqual([expect.objectContaining({ region: 'intl' })])
  })
})