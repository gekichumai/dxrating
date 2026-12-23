import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import { fetchEventSource } from '@microsoft/fetch-event-source'
import { act, render, renderHook, screen } from '@testing-library/react'
import toast, { Toaster } from 'react-hot-toast'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import { importFromNETRecords } from '../importFromNETRecords'
import { showNetAutoImportPausedNotice } from '../NetAutoImportPausedNotice'
import { netImportProgress } from '../netImportProgressStore'
import { netAutoImportFailures, netCredentials, netLoginHolds } from '../netImportStorage'
import {
  holdNetLogin,
  NET_LOGIN_RESTRICTED_HOLD_MS,
  netLoginHoldUntil,
  keepNetLoginHoldForSaved,
  savedNetLoginHoldUntil,
  useNetLoginHold,
} from '../netLoginHold'

vi.mock('@microsoft/fetch-event-source', () => ({ fetchEventSource: vi.fn() }))

const catalog = getSongCatalog(catalogSnapshot, VersionEnum.PRiSMPLUS)
const SAVED = { region: 'intl' as const, username: 'synthetic-player', password: 'synthetic-password' }
const NOW = Date.parse('2026-12-22T12:00:00.000Z')

// What the backend's SSE route sends when the international SEGA ID login is "subject to login restrictions"
const LOCKOUT_EVENT = {
  code: 'LOGIN_RESTRICTED',
  error: 'The entered SEGA ID is currently subject to login restrictions. Please log in again after a while.',
}

/** The SSE route answers one event */
const routeAnswers = (event: 'error' | 'data', data: unknown) =>
  vi.mocked(fetchEventSource).mockImplementationOnce(async (_url, options) => {
    await options.onopen?.(new Response(null, { status: 200 }))
    options.onmessage?.({ id: '', event, data: JSON.stringify(data) })
  })
const routeAnswersLockout = () => routeAnswers('error', LOCKOUT_EVENT)

/** The holds after SEGA locked SAVED out at `at` */
const lockedOutAt = (at: number) => {
  holdNetLogin(SAVED, at)
  return netLoginHolds.get()
}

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
  vi.useRealTimers()
  vi.mocked(fetchEventSource).mockReset()
  localStorage.clear()
  sessionStorage.clear()
  netImportProgress.update(null)
  toast.remove()
  resetAnalyticsForTests()
})

const eventsNamed = (name: string) =>
  capture.mock.calls.filter(([event]) => event === name).map(([, properties]) => properties as Record<string, unknown>)

describe('netLoginHoldUntil', () => {
  it('holds the locked credentials for 30 minutes after the lockout', () => {
    const holds = lockedOutAt(NOW)
    expect(netLoginHoldUntil({ holds, credentials: SAVED, now: NOW + 1000 })).toBe(NOW + NET_LOGIN_RESTRICTED_HOLD_MS)
    expect(NET_LOGIN_RESTRICTED_HOLD_MS).toBe(30 * 60 * 1000)
  })

  it('ends by itself when the 30 minutes are up', () => {
    const holds = lockedOutAt(NOW)
    expect(netLoginHoldUntil({ holds, credentials: SAVED, now: NOW + NET_LOGIN_RESTRICTED_HOLD_MS - 1 })).not.toBeNull()
    expect(netLoginHoldUntil({ holds, credentials: SAVED, now: NOW + NET_LOGIN_RESTRICTED_HOLD_MS })).toBeNull()
  })

  it('does not hold other credentials: a new password or SEGA ID lifts it', () => {
    const holds = lockedOutAt(NOW)
    expect(netLoginHoldUntil({ holds, credentials: { ...SAVED, password: 'new-password' }, now: NOW })).toBeNull()
    expect(netLoginHoldUntil({ holds, credentials: { ...SAVED, username: 'other-player' }, now: NOW })).toBeNull()
    expect(netLoginHoldUntil({ holds, credentials: null, now: NOW })).toBeNull()
    expect(netLoginHoldUntil({ holds: null, credentials: SAVED, now: NOW })).toBeNull()
  })

  it('drops a stored hold once it has ended, when it is next read', () => {
    holdNetLogin(SAVED, NOW)
    expect(savedNetLoginHoldUntil(NOW + 1000)).toBe(NOW + NET_LOGIN_RESTRICTED_HOLD_MS)
    expect(localStorage.getItem('net-login-holds')).not.toBeNull()

    expect(savedNetLoginHoldUntil(NOW + NET_LOGIN_RESTRICTED_HOLD_MS)).toBeNull()
    expect(localStorage.getItem('net-login-holds')).toBeNull()
  })
})

describe('an import after SEGA’s lockout', () => {
  it('records the hold on a manual lockout and sends no second login while it lasts', async () => {
    routeAnswersLockout()
    const repository = new LocalScoreRepository(null)

    await importFromNETRecords(catalog, repository, 'merge', undefined, SAVED)
    expect(fetchEventSource).toHaveBeenCalledTimes(1)
    expect(netLoginHoldUntil({ holds: netLoginHolds.get(), credentials: SAVED, now: Date.now() })).not.toBeNull()

    await importFromNETRecords(catalog, repository, 'merge', undefined, SAVED)
    await importFromNETRecords(catalog, repository, 'merge')

    expect(fetchEventSource).toHaveBeenCalledTimes(1)
    expect(eventsNamed('rating_import_blocked')).toEqual([
      { source: 'maimai_net', reason: 'login_restricted_cooldown', trigger: 'manual' },
      { source: 'maimai_net', reason: 'login_restricted_cooldown', trigger: 'automatic' },
    ])
    const snapshot = netImportProgress.getSnapshot()
    expect(snapshot?.status).toBe('error')
    render(<>{snapshot?.message}</>)
    expect(screen.getByText('SEGA is temporarily restricting sign-in for this SEGA ID.')).toBeTruthy()
    expect(screen.getByText(/You can import with this SEGA ID again after/)).toBeTruthy()
  })

  it('holds typed credentials that are not saved in this tab only, storing nothing in localStorage', async () => {
    netCredentials.remove()
    const typed = { ...SAVED, username: 'typed-player' }
    routeAnswersLockout()

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, typed)
    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, typed)

    expect(fetchEventSource).toHaveBeenCalledTimes(1)
    expect(Object.keys(localStorage)).toEqual([])
    expect(sessionStorage.getItem('net-login-holds')).not.toBeNull()
    expect(renderHook(() => useNetLoginHold(typed)).result.current).not.toBeNull()

    // A new tab knows nothing of it
    sessionStorage.clear()
    routeAnswersLockout()
    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, typed)
    expect(fetchEventSource).toHaveBeenCalledTimes(2)
  })

  it('keeps the hold for the automatic import when the locked credentials are saved afterwards', async () => {
    netCredentials.remove()
    const typed = { ...SAVED, username: 'typed-player' }
    routeAnswersLockout()
    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, typed)

    // The player ticks "Remember credentials" (the dialog saves them), then opens DXRating in a new tab
    netCredentials.set(typed)
    keepNetLoginHoldForSaved(typed, Date.now())
    sessionStorage.clear()

    expect(savedNetLoginHoldUntil(Date.now())).not.toBeNull()
    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge')
    expect(fetchEventSource).toHaveBeenCalledTimes(1)
    expect(eventsNamed('rating_import_blocked')).toEqual([expect.objectContaining({ trigger: 'automatic' })])
  })

  it('holds nothing after a rejected password', async () => {
    routeAnswers('error', { code: 'INVALID_CREDENTIALS', error: 'rejected' })

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, SAVED)

    expect(netLoginHolds.get()).toBeNull()
  })

  it('signs in again with new credentials during the hold', async () => {
    holdNetLogin(SAVED, Date.now())
    const changed = { ...SAVED, password: 'new-password' }
    netCredentials.set(changed)
    routeAnswersLockout()

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, changed)

    expect(fetchEventSource).toHaveBeenCalledTimes(1)
    expect(eventsNamed('rating_import_blocked')).toEqual([])
  })

  it('keeps the hold when another SEGA ID imports meanwhile, whether it succeeds or fails', async () => {
    routeAnswersLockout()
    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, SAVED)

    const other = { ...SAVED, username: 'other-player' }
    netCredentials.set(other)
    routeAnswers('data', { music: [], recent: [] })
    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge')
    expect(netAutoImportFailures.get()).toBeNull()
    routeAnswers('error', { code: 'INVALID_CREDENTIALS', error: 'rejected' })
    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge')

    // Back to the locked SEGA ID inside its 30 minutes: still no login
    netCredentials.set(SAVED)
    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge')
    expect(fetchEventSource).toHaveBeenCalledTimes(3)
    expect(eventsNamed('rating_import_blocked')).toHaveLength(1)
  })
})

describe('useNetLoginHold', () => {
  it('reports the hold after mount and ends it at its time without another change', () => {
    vi.useFakeTimers({ now: NOW + 60_000 })
    lockedOutAt(NOW)

    const { result } = renderHook(() => useNetLoginHold(SAVED))
    expect(result.current).toBe(NOW + NET_LOGIN_RESTRICTED_HOLD_MS)

    act(() => {
      vi.advanceTimersByTime(NET_LOGIN_RESTRICTED_HOLD_MS - 60_000)
    })
    expect(result.current).toBeNull()
    expect(localStorage.getItem('net-login-holds')).toBeNull()
  })

  it('lifts the hold when the saved credentials change', () => {
    lockedOutAt(Date.now())
    const { result, rerender } = renderHook(({ credentials }) => useNetLoginHold(credentials), {
      initialProps: { credentials: SAVED },
    })
    expect(result.current).not.toBeNull()

    rerender({ credentials: { ...SAVED, password: 'new-password' } })
    expect(result.current).toBeNull()
  })
})

describe('the paused auto-import notice during the hold', () => {
  it('disables "Retry now" and says when importing works again', async () => {
    lockedOutAt(Date.now())
    const onRetry = vi.fn()
    render(<Toaster />)

    act(() => {
      showNetAutoImportPausedNotice({ failure: 'loginRestricted', locale: 'en', onRetry })
    })

    const retry = await screen.findByRole('button', { name: 'Retry now' })
    expect((retry as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/You can import with this SEGA ID again after/)).toBeTruthy()
  })
})