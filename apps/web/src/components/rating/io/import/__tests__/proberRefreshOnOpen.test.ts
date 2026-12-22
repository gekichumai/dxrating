import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { VersionEnum } from '@gekichumai/dxdata'
import type { ImportJobDTO } from '@gekichumai/api-contract'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { importReviewController } from '@/models/scores/importReview'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import type { ScoreRepository, WebScoreRepository } from '@/models/scores/ScoreRepository'
import { storedDivingFishProfile } from '../divingFishImport'
import { importFromDivingFish } from '../divingFishImport'
import { storedKamaitachiProfile } from '../kamaitachiImport'
import { storedMaishiftProfile } from '../maishiftImport'
import {
  autoProberImportKey,
  divingFishAccount,
  kamaitachiAccount,
  maishiftAccount,
  PROBER_REFRESH_INTERVAL,
  proberAccount,
  proberRefreshStates,
  recordProberFailure,
  recordProberSuccess,
} from '../proberAutoRefresh'
import { refreshProbersOnOpen } from '../proberRefreshOnOpen'

const mocks = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: mocks.toast.success, error: mocks.toast.error, dismiss: vi.fn() }),
}))
vi.mock('@sentry/tanstackstart-react', () => ({ metrics: { count: vi.fn(), distribution: vi.fn() } }))

const catalog = getSongCatalog(catalogSnapshot, VersionEnum.PRiSMPLUS)
const sheet = catalog.sheets.find((s) => s.difficulty === 'master' && s.type === 'dx' && !s.isTypeUtage)!

/** One B35 row of a public Diving-Fish B50, for a chart in the catalog */
const divingFishB50 = (achievements: number) => ({
  additional_rating: 0,
  nickname: 'synthetic',
  plate: null,
  rating: 0,
  user_general_data: null,
  username: 'synthetic',
  charts: {
    dx: [],
    sd: [
      {
        achievements,
        ds: 13,
        dxScore: 0,
        fc: '',
        fs: '',
        level: '13',
        level_index: 3,
        level_label: 'Master',
        ra: 0,
        rate: 'sss',
        song_id: 0,
        title: sheet.title,
        type: 'DX',
      },
    ],
  },
})

const HOUR = 60 * 60 * 1000
const PROFILE = { username: 'synthetic' }
const DF_ACCOUNT = divingFishAccount(PROFILE)!

let capture: ReturnType<typeof vi.fn>
let fetchMock: ReturnType<typeof vi.fn>
let repository: LocalScoreRepository

const eventsNamed = (name: string) =>
  capture.mock.calls.filter(([event]) => event === name).map(([, properties]) => properties as Record<string, unknown>)

const answer = (status: number, body: unknown) =>
  fetchMock.mockResolvedValueOnce(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  )

const open = (now: number, overrides: Partial<Parameters<typeof refreshProbersOnOpen>[0]> = {}) =>
  refreshProbersOnOpen({ catalog, repository, saveId: null, userId: null, locale: 'en', now, ...overrides })

beforeEach(() => {
  // An import records its success at Date.now(): with a running clock, a slow run moves the end of the cooldown
  vi.useFakeTimers({ toFake: ['Date'] })
  capture = vi.fn()
  attachAnalyticsClient({
    capture,
    get_property: () => undefined,
    identify: vi.fn(),
    register: vi.fn(),
    reset: vi.fn(),
  } as unknown as AnalyticsClient)
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  repository = new LocalScoreRepository(null)
  storedDivingFishProfile.set(PROFILE)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  localStorage.clear()
  resetAnalyticsForTests()
})

describe('Diving-Fish refresh on page open', () => {
  it('does nothing for a visitor who has never imported from Diving-Fish, profile or not', async () => {
    await open(Date.now())
    expect(fetchMock).not.toHaveBeenCalled()
    expect(capture).not.toHaveBeenCalled()
  })

  it('merges the public B50 once the interval has passed, tags it automatic and says what changed', async () => {
    const now = Date.now()
    recordProberSuccess('diving-fish', DF_ACCOUNT, now - PROBER_REFRESH_INTERVAL)
    answer(200, divingFishB50(100.5))

    await open(now)

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toEqual({ b50: 1, username: 'synthetic' })
    expect(repository.entries()).toEqual([expect.objectContaining({ sheetId: sheet.id, achievementRate: 100.5 })])
    expect(eventsNamed('rating_import_started')).toEqual([
      { source: 'diving_fish', mode: 'merge', trigger: 'automatic' },
    ])
    expect(eventsNamed('rating_import_succeeded')).toEqual([
      expect.objectContaining({ source: 'diving_fish', mode: 'merge', trigger: 'automatic', entry_count: 1 }),
    ])
    expect(mocks.toast.success).toHaveBeenCalledWith('Imported from Diving-Fish: 1 new', {
      id: 'prober-refresh-diving-fish',
      duration: 6000,
    })
    expect(proberRefreshStates['diving-fish'].get()?.lastSuccess).toBeGreaterThanOrEqual(now)
  })

  it('stays quiet when the B50 has nothing new', async () => {
    const now = Date.now()
    recordProberSuccess('diving-fish', DF_ACCOUNT, now - PROBER_REFRESH_INTERVAL)
    answer(200, divingFishB50(100.5))
    await open(now)
    mocks.toast.success.mockClear()

    answer(200, divingFishB50(100.5))
    await open(now + PROBER_REFRESH_INTERVAL + 1)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })

  it('never refreshes inside the 6-hour interval, and reports no skip for it', async () => {
    const now = Date.now()
    recordProberSuccess('diving-fish', DF_ACCOUNT, now - 5 * HOUR)

    await open(now)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(capture).not.toHaveBeenCalled()
  })

  it('backs off after a server error, quietly, and skips with the reason until the backoff ends', async () => {
    const now = Date.now()
    recordProberSuccess('diving-fish', DF_ACCOUNT, now - PROBER_REFRESH_INTERVAL)
    answer(502, 'bad gateway')

    await open(now)

    const failures = proberRefreshStates['diving-fish'].get()!.failures!
    expect(failures).toMatchObject({ lastFailure: 'unavailable', consecutiveFailures: 1, pausedForCredentials: false })
    expect(failures.notBefore! - failures.lastFailureAt).toBe(HOUR)
    expect(eventsNamed('rating_import_failed')).toEqual([
      expect.objectContaining({ source: 'diving_fish', error_code: 'provider_error', trigger: 'automatic' }),
    ])
    expect(mocks.toast.error).not.toHaveBeenCalled()

    await open(failures.notBefore! - 1)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(eventsNamed('auto_import_skipped')).toEqual([
      { source: 'diving_fish', reason: 'backoff', last_failure: 'unavailable', consecutive_failures: 1 },
    ])

    answer(502, 'bad gateway')
    await open(failures.notBefore!)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const second = proberRefreshStates['diving-fish'].get()!.failures!
    expect(second.consecutiveFailures).toBe(2)
    expect(second.notBefore! - second.lastFailureAt).toBe(2 * HOUR)
  })

  it('pauses when Diving-Fish refuses the profile: says so once, then skips without asking again', async () => {
    const now = Date.now()
    recordProberSuccess('diving-fish', DF_ACCOUNT, now - PROBER_REFRESH_INTERVAL)
    answer(400, { message: 'user not exists' })

    await open(now)

    expect(mocks.toast.error).toHaveBeenCalledOnce()
    expect(mocks.toast.error.mock.calls[0]![0]).toMatch(/^Unable to import from diving-fish\./)
    expect(proberRefreshStates['diving-fish'].get()!.failures).toMatchObject({ pausedForCredentials: true })

    mocks.toast.error.mockClear()
    await open(now + 30 * 24 * HOUR)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(eventsNamed('auto_import_skipped')).toEqual([
      { source: 'diving_fish', reason: 'paused', last_failure: 'invalidCredentials', consecutive_failures: 1 },
    ])
  })

  it('a manual import opts the visitor in, and lifts a pause', async () => {
    const now = Date.now()
    recordProberSuccess('diving-fish', DF_ACCOUNT, now - PROBER_REFRESH_INTERVAL)
    answer(403, { message: 'privacy' })
    await open(now)
    expect(proberRefreshStates['diving-fish'].get()!.failures).toMatchObject({ pausedForCredentials: true })

    // The visitor imports by hand from the dialog, and confirms its preview
    const unsubscribe = importReviewController.subscribe(() => importReviewController.getRequest()?.resolve(true))
    answer(200, divingFishB50(100))
    const outcome = await importFromDivingFish(catalog, PROFILE, repository, { trigger: 'manual' })
    unsubscribe()

    expect(outcome).toMatchObject({ path: 'local', applied: true })
    expect(proberRefreshStates['diving-fish'].get()).toMatchObject({ account: DF_ACCOUNT, failures: null })
    expect(eventsNamed('rating_import_started').at(-1)).toEqual({
      source: 'diving_fish',
      mode: 'replace',
      trigger: 'manual',
    })
  })

  it('on a cloud save, runs the server import as auto with a key per save and interval', async () => {
    const now = Date.now()
    recordProberSuccess('diving-fish', DF_ACCOUNT, now - PROBER_REFRESH_INTERVAL)
    const job = {
      counts: { fetched: 50, inserted: 0, improved: 2, provenanceUpgraded: 0, unchanged: 48, keptUserEdit: 0 },
    } as unknown as ImportJobDTO
    const runServerImport = vi.fn(async function* () {
      yield { stage: 'done', progress: 1, job }
    })
    const cloud = {
      kind: 'cloud',
      serverImportsEnabled: true,
      runServerImport,
      entries: () => [],
    } as unknown as ScoreRepository & WebScoreRepository

    await open(now, { repository: cloud, saveId: 'save-1' })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(runServerImport).toHaveBeenCalledWith('diving-fish', {
      username: 'synthetic',
      trigger: 'auto',
      idempotencyKey: autoProberImportKey('diving-fish', 'save-1', 0, now),
    })
    expect(mocks.toast.success).toHaveBeenCalledWith('Imported from Diving-Fish: 2 improved', expect.anything())
    expect(eventsNamed('rating_import_succeeded')).toEqual([
      expect.objectContaining({ source: 'diving_fish', trigger: 'automatic', entry_count: 50 }),
    ])
  })

  it('on a cloud save, a retry after a failure sends a new key, so the server does not replay the failed job', async () => {
    const now = Date.now()
    recordProberSuccess('diving-fish', DF_ACCOUNT, now - PROBER_REFRESH_INTERVAL)
    recordProberFailure('diving-fish', DF_ACCOUNT, 'unavailable', now - 2 * HOUR)
    const job = {
      counts: { fetched: 50, inserted: 0, improved: 0, provenanceUpgraded: 0, unchanged: 50, keptUserEdit: 0 },
    } as unknown as ImportJobDTO
    const runServerImport = vi.fn(async function* () {
      yield { stage: 'done', progress: 1, job }
    })
    const cloud = {
      kind: 'cloud',
      serverImportsEnabled: true,
      runServerImport,
      entries: () => [],
    } as unknown as ScoreRepository & WebScoreRepository

    await open(now, { repository: cloud, saveId: 'save-1' })

    const retryKey = autoProberImportKey('diving-fish', 'save-1', 1, now)
    expect(retryKey).not.toBe(autoProberImportKey('diving-fish', 'save-1', 0, now))
    expect(runServerImport).toHaveBeenCalledWith('diving-fish', expect.objectContaining({ idempotencyKey: retryKey }))
    expect(proberRefreshStates['diving-fish'].get()).toMatchObject({ account: DF_ACCOUNT, failures: null })
  })
})

describe('LXNS refresh on page open', () => {
  const LXNS_ACCOUNT = proberAccount('lxns', 'user-1')
  /** The requests to the backend's LXNS import, which reads the connection the server holds */
  const lxnsStarts = () =>
    fetchMock.mock.calls.filter(([input]) =>
      (input instanceof Request ? input.url : String(input)).endsWith('/api/v1/io/import/lxns/start'),
    )

  it('runs only for the signed-in user who imported, through the connection the server holds', async () => {
    const now = Date.now()
    recordProberSuccess('lxns', LXNS_ACCOUNT, now - PROBER_REFRESH_INTERVAL)

    await open(now, { userId: null })
    await open(now, { userId: 'user-2' })
    expect(fetchMock).not.toHaveBeenCalled()

    answer(200, { scores: [], count: 0 })
    await open(now, { userId: 'user-1' })
    expect(lxnsStarts()).toHaveLength(1)
    expect(eventsNamed('rating_import_succeeded')).toEqual([
      expect.objectContaining({ source: 'lxns', mode: 'merge', trigger: 'automatic' }),
    ])
  })

  it('pauses after the connection is gone and asks to reconnect once', async () => {
    const now = Date.now()
    recordProberSuccess('lxns', LXNS_ACCOUNT, now - PROBER_REFRESH_INTERVAL)
    answer(400, {
      defined: false,
      code: 'BAD_REQUEST',
      status: 400,
      message: 'LXNS connection expired. Please reconnect your account.',
    })

    await open(now, { userId: 'user-1' })

    expect(lxnsStarts()).toHaveLength(1)
    expect(mocks.toast.error).toHaveBeenCalledWith(
      'Your LXNS connection has expired. Reconnect your account to keep importing.',
      { id: 'prober-refresh-lxns', duration: 6000 },
    )
    expect(eventsNamed('rating_import_failed')).toEqual([
      expect.objectContaining({ source: 'lxns', error_code: 'reconnect_required', trigger: 'automatic' }),
    ])

    await open(now + 7 * HOUR, { userId: 'user-1' })
    expect(lxnsStarts()).toHaveLength(1)
    expect(eventsNamed('auto_import_skipped')).toEqual([expect.objectContaining({ source: 'lxns', reason: 'paused' })])
  })
})

describe('maishift refresh on page open', () => {
  it('refreshes remembered public @handle on page open after cooldown', async () => {
    const now = Date.now()
    storedMaishiftProfile.set({ mode: 'handle', handle: 'alice', region: 'intl' })
    const account = maishiftAccount(null, storedMaishiftProfile.get())!
    recordProberSuccess('maishift', account, now - PROBER_REFRESH_INTERVAL)

    answer(200, {
      handle: 'alice',
      region: 'intl',
      syncedAt: '2026-12-07T00:00:00Z',
      records: [],
      best: { new: [], old: [] },
      songs: [],
    })
    await open(now)

    const calls = fetchMock.mock.calls.filter(([input]) =>
      (input instanceof Request ? input.url : String(input)).includes('/api/v1/io/import/maishift/public-records'),
    )
    expect(calls).toHaveLength(1)
    expect(eventsNamed('rating_import_succeeded')).toEqual([
      expect.objectContaining({ source: 'maishift', mode: 'merge', trigger: 'automatic' }),
    ])
  })

  it('refreshes connected OAuth only for the signed-in user who imported on a cloud save', async () => {
    const now = Date.now()
    storedMaishiftProfile.set({ mode: 'oauth', region: 'jp' })
    const account = maishiftAccount('user-1', storedMaishiftProfile.get())!
    recordProberSuccess('maishift', account, now - PROBER_REFRESH_INTERVAL)

    const job = {
      counts: { fetched: 10, inserted: 1, improved: 0, provenanceUpgraded: 0, unchanged: 9, keptUserEdit: 0 },
    } as unknown as ImportJobDTO
    const runServerImport = vi.fn(async function* () {
      yield { stage: 'done', progress: 1, job }
    })
    const cloud = {
      kind: 'cloud',
      serverImportsEnabled: true,
      runServerImport,
      entries: () => [],
    } as unknown as ScoreRepository & WebScoreRepository

    await open(now, { repository: cloud, saveId: 'save-1', userId: 'user-2' })
    expect(runServerImport).not.toHaveBeenCalled()

    await open(now, { repository: cloud, saveId: 'save-1', userId: 'user-1' })
    expect(runServerImport).toHaveBeenCalledWith('maishift', {
      mode: 'oauth',
      region: 'jp',
      trigger: 'auto',
      idempotencyKey: autoProberImportKey('maishift', 'save-1', 0, now),
    })
  })
})

describe('Kamaitachi and Diving-Fish OAuth refresh on page open', () => {
  it('refreshes remembered Kamaitachi public user on page open after cooldown', async () => {
    const now = Date.now()
    storedKamaitachiProfile.set({ mode: 'public', user: 'tachi_alice' })
    const account = kamaitachiAccount(null, storedKamaitachiProfile.get())!
    recordProberSuccess('kamaitachi', account, now - PROBER_REFRESH_INTERVAL)

    answer(200, {
      userId: 'tachi_alice',
      username: 'tachi_alice',
      pbs: [],
      charts: [],
      songs: [],
    })
    await open(now)

    const calls = fetchMock.mock.calls.filter(([input]) =>
      (input instanceof Request ? input.url : String(input)).includes('/api/v1/io/import/kamaitachi/public-records'),
    )
    expect(calls).toHaveLength(1)
    expect(eventsNamed('rating_import_succeeded')).toEqual([
      expect.objectContaining({ source: 'kamaitachi', mode: 'merge', trigger: 'automatic' }),
    ])
  })

  it('refreshes Diving-Fish OAuth and Kamaitachi OAuth on cloud save only for the owning signed-in user', async () => {
    const now = Date.now()
    storedDivingFishProfile.set({ mode: 'oauth' })
    recordProberSuccess(
      'diving-fish',
      divingFishAccount(storedDivingFishProfile.get(), 'user-1')!,
      now - PROBER_REFRESH_INTERVAL,
    )
    storedKamaitachiProfile.set({ mode: 'oauth' })
    recordProberSuccess(
      'kamaitachi',
      kamaitachiAccount('user-1', storedKamaitachiProfile.get())!,
      now - PROBER_REFRESH_INTERVAL,
    )

    const job = {
      counts: { fetched: 5, inserted: 1, improved: 0, provenanceUpgraded: 0, unchanged: 4, keptUserEdit: 0 },
    } as unknown as ImportJobDTO
    const runServerImport = vi.fn(async function* () {
      yield { stage: 'done', progress: 1, job }
    })
    const cloud = {
      kind: 'cloud',
      serverImportsEnabled: true,
      runServerImport,
      entries: () => [],
    } as unknown as ScoreRepository & WebScoreRepository

    await open(now, { repository: cloud, saveId: 'save-1', userId: 'user-2' })
    expect(runServerImport).not.toHaveBeenCalled()

    await open(now, { repository: cloud, saveId: 'save-1', userId: 'user-1' })
    expect(runServerImport).toHaveBeenCalledWith('diving-fish', {
      mode: 'oauth',
      trigger: 'auto',
      idempotencyKey: autoProberImportKey('diving-fish', 'save-1', 0, now),
    })
    expect(runServerImport).toHaveBeenCalledWith('kamaitachi', {
      mode: 'oauth',
      trigger: 'auto',
      idempotencyKey: autoProberImportKey('kamaitachi', 'save-1', 0, now),
    })
  })
})