import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { SongCatalog } from '@gekichumai/maimai-domain'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { orpc } from '@/lib/orpc'
import { credentialsFingerprint, recordNetSyncFailure } from '@/components/rating/io/import/netAutoImportPolicy'
import { netAutoImportFailures, netCredentials } from '@/components/rating/io/import/netImportStorage'
import { holdNetLogin, NET_LOGIN_RESTRICTED_HOLD_MS } from '@/components/rating/io/import/netLoginHold'
import { type ActiveSave, ActiveSaveContext } from '@/models/scores/ActiveSaveContext'
import { autoNetImportKey } from '@/models/scores/cloudImports'
import type { ScoreRepository } from '@/models/scores/ScoreRepository'
import { SideEffectorAutoImportRating, SideEffectorRefreshProbers } from '../SideEffector'

const mocks = vi.hoisted(() => ({
  importFromNETRecords: vi.fn(async () => {}),
  refreshProbersOnOpen: vi.fn(async () => {}),
  catalog: null as unknown,
  repository: null as unknown,
}))

vi.mock('../../rating/io/import/importFromNETRecords', () => ({
  importFromNETRecords: mocks.importFromNETRecords,
}))
vi.mock('../../rating/io/import/proberRefreshOnOpen', () => ({
  refreshProbersOnOpen: mocks.refreshProbersOnOpen,
}))
vi.mock('@/catalog/CatalogContext', () => ({ useCompleteSongCatalog: () => mocks.catalog }))
vi.mock('../../../models/scores/useScoreRepository', () => ({ useScoreRepository: () => mocks.repository }))
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { dismiss: vi.fn() }) }))

const catalog = { id: 'catalog' } as unknown as SongCatalog
const localRepository = { kind: 'local' } as ScoreRepository
const cloudRepository = { kind: 'cloud', serverImportsEnabled: true } as ScoreRepository

const activeSave = (overrides: Partial<ActiveSave>): ActiveSave => ({
  kind: 'local',
  decided: true,
  saveId: null,
  cloudRepository: null,
  setActiveSaveId: () => {},
  flushBeforeSignOut: async () => {},
  listSaves: async () => [],
  userId: 'user-1',
  features: null,
  refreshFeatures: () => {},
  ...overrides,
})

const SAVED = { region: 'jp' as const, username: 'synthetic', password: 'saved' }

let queryClient: QueryClient

/** The backend's maimai NET status, as the auto-import reads it before signing in */
const netStatus = (jp: 'ok' | 'maintenance') =>
  queryClient.setQueryData(orpc.maimaiNet.status.queryOptions().queryKey, {
    intl: { status: 'ok', checkedAt: '2026-12-03T00:00:00.000Z' },
    jp: { status: jp, checkedAt: '2026-12-03T00:00:00.000Z' },
  })

const Providers = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

function renderWith(save: ActiveSave) {
  return render(
    <ActiveSaveContext.Provider value={save}>
      <SideEffectorAutoImportRating />
    </ActiveSaveContext.Provider>,
    { wrapper: Providers },
  )
}

/** Lets the maintenance check settle before the import starts */
const settled = () => act(async () => {})

let capture: ReturnType<typeof vi.fn>

beforeEach(() => {
  // 12:00 JST, outside both servers' daily maintenance windows, whenever the suite runs
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.parse('2026-12-03T03:00:00Z'))
  mocks.importFromNETRecords.mockReset()
  mocks.catalog = catalog
  mocks.repository = localRepository
  localStorage.setItem('rating-auto-import-from-net', JSON.stringify('merge'))
  queryClient = new QueryClient()
  netStatus('ok')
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
  vi.useRealTimers()
  localStorage.clear()
  vi.mocked(toast).mockClear()
  resetAnalyticsForTests()
})

const skipped = () => capture.mock.calls.filter(([event]) => event === 'auto_import_skipped').map(([, props]) => props)

describe('SideEffectorAutoImportRating', () => {
  it('waits until the active save is decided', async () => {
    const { rerender } = renderWith(activeSave({ decided: false }))
    await settled()
    expect(mocks.importFromNETRecords).not.toHaveBeenCalled()

    rerender(
      <ActiveSaveContext.Provider value={activeSave({ decided: true })}>
        <SideEffectorAutoImportRating />
      </ActiveSaveContext.Provider>,
    )
    await settled()
    expect(mocks.importFromNETRecords).toHaveBeenCalledTimes(1)
  })

  it('imports into the local save once, without cloud options, as before', async () => {
    const { rerender } = renderWith(activeSave({}))
    await settled()

    expect(mocks.importFromNETRecords).toHaveBeenCalledWith(
      catalog,
      localRepository,
      'merge',
      undefined,
      undefined,
      undefined,
    )
    // Re-renders and another repository object do not import again for the same catalog
    mocks.repository = { kind: 'local' } as ScoreRepository
    rerender(
      <ActiveSaveContext.Provider value={activeSave({})}>
        <SideEffectorAutoImportRating />
      </ActiveSaveContext.Provider>,
    )
    await settled()
    expect(mocks.importFromNETRecords).toHaveBeenCalledTimes(1)
  })

  it('runs on a cloud save as an auto import with the save’s 15-minute key', async () => {
    mocks.repository = cloudRepository
    renderWith(activeSave({ kind: 'cloud', saveId: 'dsav_one' }))
    await settled()

    expect(mocks.importFromNETRecords).toHaveBeenCalledWith(catalog, cloudRepository, 'merge', undefined, undefined, {
      trigger: 'auto',
      idempotencyKey: autoNetImportKey('dsav_one'),
    })
  })

  it.each([
    ['SEGA ID', { ...SAVED, username: '' }],
    ['SEGA ID (spaces only)', { ...SAVED, username: '   ' }],
    ['password', { ...SAVED, password: '' }],
  ])(
    'sends no request when the saved %s is empty or blank, and reports missing_credentials',
    async (_field, credentials) => {
      netCredentials.set(credentials)
      mocks.repository = cloudRepository
      const statusLookup = vi.spyOn(queryClient, 'fetchQuery')
      renderWith(activeSave({ kind: 'cloud', saveId: 'dsav_one' }))
      await settled()

      expect(statusLookup).not.toHaveBeenCalled()
      expect(mocks.importFromNETRecords).not.toHaveBeenCalled()
      expect(skipped()).toEqual([{ source: 'maimai_net', reason: 'missing_credentials', region: 'jp' }])
      expect(toast).not.toHaveBeenCalled()
    },
  )

  it('still imports with complete saved credentials', async () => {
    netCredentials.set(SAVED)
    renderWith(activeSave({}))
    await settled()

    expect(mocks.importFromNETRecords).toHaveBeenCalledTimes(1)
    expect(skipped()).toEqual([])
  })

  it('does nothing without the catalog, with auto import off, or within the cooldown', async () => {
    mocks.catalog = null
    renderWith(activeSave({})).unmount()

    mocks.catalog = catalog
    localStorage.removeItem('rating-auto-import-from-net')
    renderWith(activeSave({})).unmount()

    localStorage.setItem('rating-auto-import-from-net', JSON.stringify('merge'))
    localStorage.setItem('net-import-last-success', String(Date.now()))
    renderWith(activeSave({})).unmount()
    await settled()

    expect(mocks.importFromNETRecords).not.toHaveBeenCalled()
    expect(skipped()).toEqual([expect.objectContaining({ reason: 'cooldown' })])
  })

  describe('after a failure (meta#99, the iOS MaimaiNETSyncPolicy)', () => {
    const failed = (failure: 'invalidCredentials' | 'loginRestricted' | 'unavailable', credentials = SAVED) =>
      netAutoImportFailures.set(
        recordNetSyncFailure({
          failure,
          region: 'jp',
          state: null,
          credentials: credentialsFingerprint(credentials),
          now: Date.now(),
        }),
      )

    beforeEach(() => {
      netCredentials.set(SAVED)
    })

    it('sends no password after SEGA rejected it, shows one paused notice, and its retry imports as the player', async () => {
      failed('invalidCredentials')
      renderWith(activeSave({}))
      await settled()

      expect(mocks.importFromNETRecords).not.toHaveBeenCalled()
      expect(skipped()).toEqual([
        expect.objectContaining({ reason: 'paused', region: 'jp', last_failure: 'invalidCredentials' }),
      ])
      expect(toast).toHaveBeenCalledTimes(1)
      const [notice, options] = vi.mocked(toast).mock.calls[0]!
      expect(options).toMatchObject({ id: 'net-auto-import-paused', duration: Number.POSITIVE_INFINITY })

      render(<>{notice as ReactNode}</>)
      expect(screen.getByText(/didn't accept the saved SEGA ID or password/)).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Retry now' }))
      expect(mocks.importFromNETRecords).toHaveBeenCalledWith(catalog, localRepository, 'merge', undefined, SAVED)
    })

    it('retries with the password the player saved after the notice appeared, not the rejected one', async () => {
      failed('invalidCredentials')
      renderWith(activeSave({}))
      await settled()

      // The player follows the notice: fixes the password under "Import from maimai NET", which saves it as they type
      const FIXED = { ...SAVED, password: 'fixed' }
      netCredentials.set(FIXED)
      render(<>{vi.mocked(toast).mock.calls[0]![0] as ReactNode}</>)
      fireEvent.click(screen.getByRole('button', { name: 'Retry now' }))
      expect(mocks.importFromNETRecords).toHaveBeenCalledWith(catalog, localRepository, 'merge', undefined, FIXED)
    })

    it('says SEGA is restricting sign-in when that was the reason', async () => {
      failed('loginRestricted')
      renderWith(activeSave({}))
      await settled()

      render(<>{vi.mocked(toast).mock.calls[0]![0] as ReactNode}</>)
      expect(screen.getByText(/temporarily restricting sign-in for the saved SEGA ID/)).toBeTruthy()
      expect(mocks.importFromNETRecords).not.toHaveBeenCalled()
    })

    it('skips as login_restricted_cooldown during the 30-minute hold after a lockout, with "Retry now" disabled', async () => {
      failed('loginRestricted')
      holdNetLogin(SAVED, Date.now())
      renderWith(activeSave({}))
      await settled()

      expect(mocks.importFromNETRecords).not.toHaveBeenCalled()
      expect(skipped()).toEqual([{ source: 'maimai_net', reason: 'login_restricted_cooldown', region: 'jp' }])
      render(<>{vi.mocked(toast).mock.calls[0]![0] as ReactNode}</>)
      expect(screen.getByText(/You can import with this SEGA ID again after/)).toBeTruthy()
      await act(async () => {})
      expect((screen.getByRole('button', { name: 'Retry now' }) as HTMLButtonElement).disabled).toBe(true)
    })

    it('skips as paused, not as the hold, once the 30 minutes are up', async () => {
      failed('loginRestricted')
      holdNetLogin(SAVED, Date.now() - NET_LOGIN_RESTRICTED_HOLD_MS)
      renderWith(activeSave({}))
      await settled()

      expect(mocks.importFromNETRecords).not.toHaveBeenCalled()
      expect(skipped()).toEqual([expect.objectContaining({ reason: 'paused', last_failure: 'loginRestricted' })])
    })

    it('imports again once the password is re-entered', async () => {
      failed('invalidCredentials', { ...SAVED, password: 'old' })
      renderWith(activeSave({}))
      await settled()

      expect(mocks.importFromNETRecords).toHaveBeenCalledTimes(1)
      expect(toast).not.toHaveBeenCalled()
    })

    it('stays quiet while backing off after an unknown failure', async () => {
      failed('unavailable')
      renderWith(activeSave({}))
      await settled()

      expect(mocks.importFromNETRecords).not.toHaveBeenCalled()
      expect(toast).not.toHaveBeenCalled()
      expect(skipped()).toEqual([expect.objectContaining({ reason: 'backoff', consecutive_failures: 1 })])
    })

    it('does not sign in while SEGA has the region in maintenance', async () => {
      netStatus('maintenance')
      renderWith(activeSave({}))
      await waitFor(() => expect(skipped()).toEqual([{ source: 'maimai_net', reason: 'maintenance', region: 'jp' }]))

      expect(mocks.importFromNETRecords).not.toHaveBeenCalled()
    })

    it("does not sign in inside the server's daily window, though the gateway probe says ok", async () => {
      vi.setSystemTime(Date.parse('2026-12-03T19:30:00Z')) // 04:30 JST, the Japanese server's 4:00 to 7:00 window
      netStatus('ok')
      renderWith(activeSave({}))
      await waitFor(() => expect(skipped()).toEqual([{ source: 'maimai_net', reason: 'maintenance', region: 'jp' }]))

      expect(mocks.importFromNETRecords).not.toHaveBeenCalled()
    })
  })
})
describe('SideEffectorRefreshProbers', () => {
  const renderProbers = (save: ActiveSave) =>
    render(
      <ActiveSaveContext.Provider value={save}>
        <SideEffectorRefreshProbers />
      </ActiveSaveContext.Provider>,
    )

  it('refreshes the CN probers once per catalog, into the decided save, for the signed-in user', async () => {
    mocks.refreshProbersOnOpen.mockClear()
    const { rerender } = renderProbers(activeSave({ decided: false }))
    expect(mocks.refreshProbersOnOpen).not.toHaveBeenCalled()

    mocks.repository = cloudRepository
    rerender(
      <ActiveSaveContext.Provider value={activeSave({ kind: 'cloud', saveId: 'save-1', userId: 'user-1' })}>
        <SideEffectorRefreshProbers />
      </ActiveSaveContext.Provider>,
    )
    await settled()
    expect(mocks.refreshProbersOnOpen).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ catalog, repository: cloudRepository, saveId: 'save-1', userId: 'user-1' }),
    )

    rerender(
      <ActiveSaveContext.Provider value={activeSave({ kind: 'cloud', saveId: 'save-1', userId: 'user-1' })}>
        <SideEffectorRefreshProbers />
      </ActiveSaveContext.Provider>,
    )
    await settled()
    expect(mocks.refreshProbersOnOpen).toHaveBeenCalledOnce()
  })
})