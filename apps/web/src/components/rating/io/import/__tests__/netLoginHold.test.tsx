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
import { credentialsFingerprint, recordNetSyncFailure } from '../netAutoImportPolicy'
import { showNetAutoImportPausedNotice } from '../NetAutoImportPausedNotice'
import { netImportProgress } from '../netImportProgressStore'
import { netAutoImportFailures, netCredentials } from '../netImportStorage'
import { NET_LOGIN_RESTRICTED_HOLD_MS, netLoginHoldUntil, useNetLoginHold } from '../netLoginHold'

vi.mock('@microsoft/fetch-event-source', () => ({ fetchEventSource: vi.fn() }))

const catalog = getSongCatalog(catalogSnapshot, VersionEnum.PRiSMPLUS)
const SAVED = { region: 'intl' as const, username: 'synthetic-player', password: 'synthetic-password' }
const NOW = Date.parse('2026-12-22T12:00:00.000Z')

// What the backend's SSE route sends when the international SEGA ID login is "subject to login restrictions"
const LOCKOUT_EVENT = {
  code: 'LOGIN_RESTRICTED',
  error: 'The entered SEGA ID is currently subject to login restrictions. Please log in again after a while.',
}

const routeAnswersLockout = () =>
  vi.mocked(fetchEventSource).mockImplementationOnce(async (_url, options) => {
    await options.onopen?.(new Response(null, { status: 200 }))
    options.onmessage?.({ id: '', event: 'error', data: JSON.stringify(LOCKOUT_EVENT) })
  })

const lockedOutAt = (at: number, failure: 'loginRestricted' | 'invalidCredentials' = 'loginRestricted') =>
  recordNetSyncFailure({ failure, region: 'intl', state: null, credentials: credentialsFingerprint(SAVED), now: at })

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
  netImportProgress.update(null)
  toast.remove()
  resetAnalyticsForTests()
})

const eventsNamed = (name: string) =>
  capture.mock.calls.filter(([event]) => event === name).map(([, properties]) => properties as Record<string, unknown>)

describe('netLoginHoldUntil', () => {
  it('holds the locked credentials for 30 minutes after the lockout', () => {
    const state = lockedOutAt(NOW)
    expect(netLoginHoldUntil({ state, credentials: SAVED, now: NOW + 1000 })).toBe(NOW + NET_LOGIN_RESTRICTED_HOLD_MS)
    expect(NET_LOGIN_RESTRICTED_HOLD_MS).toBe(30 * 60 * 1000)
  })

  it('ends by itself when the 30 minutes are up', () => {
    const state = lockedOutAt(NOW)
    expect(netLoginHoldUntil({ state, credentials: SAVED, now: NOW + NET_LOGIN_RESTRICTED_HOLD_MS - 1 })).not.toBeNull()
    expect(netLoginHoldUntil({ state, credentials: SAVED, now: NOW + NET_LOGIN_RESTRICTED_HOLD_MS })).toBeNull()
  })

  it('does not hold other credentials: a new password or SEGA ID lifts it', () => {
    const state = lockedOutAt(NOW)
    expect(netLoginHoldUntil({ state, credentials: { ...SAVED, password: 'new-password' }, now: NOW })).toBeNull()
    expect(netLoginHoldUntil({ state, credentials: { ...SAVED, username: 'other-player' }, now: NOW })).toBeNull()
    expect(netLoginHoldUntil({ state, credentials: null, now: NOW })).toBeNull()
  })

  it('holds only after a lockout, not after a rejected password', () => {
    expect(
      netLoginHoldUntil({ state: lockedOutAt(NOW, 'invalidCredentials'), credentials: SAVED, now: NOW }),
    ).toBeNull()
    expect(netLoginHoldUntil({ state: null, credentials: SAVED, now: NOW })).toBeNull()
  })
})

describe('an import after SEGA’s lockout', () => {
  it('records the hold on a manual lockout and sends no second login while it lasts', async () => {
    routeAnswersLockout()
    const repository = new LocalScoreRepository(null)

    await importFromNETRecords(catalog, repository, 'merge', undefined, SAVED)
    expect(fetchEventSource).toHaveBeenCalledTimes(1)
    expect(
      netLoginHoldUntil({ state: netAutoImportFailures.get(), credentials: SAVED, now: Date.now() }),
    ).not.toBeNull()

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

  it('signs in again with new credentials during the hold', async () => {
    netAutoImportFailures.set(lockedOutAt(Date.now()))
    const changed = { ...SAVED, password: 'new-password' }
    netCredentials.set(changed)
    routeAnswersLockout()

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, changed)

    expect(fetchEventSource).toHaveBeenCalledTimes(1)
    expect(eventsNamed('rating_import_blocked')).toEqual([])
  })
})

describe('useNetLoginHold', () => {
  it('reports the hold after mount and ends it at its time without another change', () => {
    vi.useFakeTimers({ now: NOW + 60_000 })
    netAutoImportFailures.set(lockedOutAt(NOW))

    const { result } = renderHook(() => useNetLoginHold(SAVED))
    expect(result.current).toBe(NOW + NET_LOGIN_RESTRICTED_HOLD_MS)

    act(() => {
      vi.advanceTimersByTime(NET_LOGIN_RESTRICTED_HOLD_MS - 60_000)
    })
    expect(result.current).toBeNull()
  })

  it('lifts the hold when the saved credentials change', () => {
    netAutoImportFailures.set(lockedOutAt(Date.now()))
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
    netAutoImportFailures.set(lockedOutAt(Date.now()))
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