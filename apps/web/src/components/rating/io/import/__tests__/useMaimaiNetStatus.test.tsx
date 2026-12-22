import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { orpc } from '@/lib/orpc'
import { isMaimaiNetInMaintenance, useMaimaiNetStatus } from '../useMaimaiNetStatus'

// The SEGA ID gateway the backend probes stays up while maimaidx-eng.com refuses connections from 1:00 to 2:00 JST
// (meta#99), so the import notice also reads each server's daily window from the shared table.

let queryClient: QueryClient

/** What the backend's gateway probe last said */
const probed = (intl: 'ok' | 'maintenance', jp: 'ok' | 'maintenance' = 'ok') =>
  queryClient.setQueryData(orpc.maimaiNet.status.queryOptions().queryKey, {
    intl: { status: intl, checkedAt: '2026-12-05T15:55:00.000Z' },
    jp: { status: jp, checkedAt: '2026-12-05T15:55:00.000Z' },
  })

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

const at = (iso: string) => vi.setSystemTime(Date.parse(iso))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  queryClient = new QueryClient()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useMaimaiNetStatus', () => {
  it.each([
    ['00:59:59 JST', '2026-12-05T15:59:59Z', null, null],
    ['01:00 JST', '2026-12-05T16:00:00Z', '2026-12-05T17:00:00Z', null],
    ['01:58 JST', '2026-12-05T16:58:00Z', '2026-12-05T17:00:00Z', null],
    ['02:00 JST', '2026-12-05T17:00:00Z', null, null],
    ['04:00 JST', '2026-12-05T19:00:00Z', null, '2026-12-05T22:00:00Z'],
    ['06:59:59 JST', '2026-12-05T21:59:59Z', null, '2026-12-05T22:00:00Z'],
    ['07:00 JST', '2026-12-05T22:00:00Z', null, null],
  ])('at %s, reads the daily windows though the probe says ok', (_, iso, intlEnd, jpEnd) => {
    at(iso)
    probed('ok')
    const { result } = renderHook(() => useMaimaiNetStatus(false), { wrapper })
    const until = (end: string | null) => (end ? Date.parse(end) : null)
    expect(result.current).toEqual({
      intl: { maintenance: intlEnd !== null, until: until(intlEnd) },
      jp: { maintenance: jpEnd !== null, until: until(jpEnd) },
    })
  })

  it('keeps maintenance the probe reported outside a window, with no end', () => {
    at('2026-12-05T12:00:00Z') // 21:00 JST
    probed('maintenance')
    const { result } = renderHook(() => useMaimaiNetStatus(false), { wrapper })
    expect(result.current.intl).toEqual({ maintenance: true, until: null })
    expect(result.current.jp).toEqual({ maintenance: false, until: null })
  })

  it('shows the window when it starts and drops it when it ends, while the import UI stays open', () => {
    at('2026-12-05T15:59:00Z') // 00:59 JST
    probed('ok')
    const { result } = renderHook(() => useMaimaiNetStatus(false), { wrapper })
    expect(result.current.intl.maintenance).toBe(false)

    act(() => {
      vi.advanceTimersByTime(60 * 1000) // 01:00 JST
    })
    expect(result.current.intl).toEqual({ maintenance: true, until: Date.parse('2026-12-05T17:00:00Z') })

    act(() => {
      vi.advanceTimersByTime(60 * 60 * 1000) // 02:00 JST
    })
    expect(result.current.intl).toEqual({ maintenance: false, until: null })
  })

  // Inside a window the backend answers `maintenance` whatever its probe saw, and that answer stays cached for 5 minutes
  it.each([
    ['intl', '2026-12-05T16:58:00Z', 2 * 60 * 1000], // 01:58 JST, then 02:00
    ['jp', '2026-12-05T21:58:00Z', 2 * 60 * 1000], // 06:58 JST, then 07:00
  ] as const)('drops a %s maintenance answer fetched inside the window once the window ends', (server, iso, toEnd) => {
    at(iso)
    probed(server === 'intl' ? 'maintenance' : 'ok', server === 'jp' ? 'maintenance' : 'ok')
    const { result } = renderHook(() => useMaimaiNetStatus(false), { wrapper })
    expect(result.current[server]).toEqual({ maintenance: true, until: Date.now() + toEnd })

    act(() => {
      vi.advanceTimersByTime(toEnd)
    })
    expect(result.current[server]).toEqual({ maintenance: false, until: null })

    // Closing and reopening the dialog while the cached answer is still fresh
    act(() => {
      vi.advanceTimersByTime(60 * 1000)
    })
    const reopened = renderHook(() => useMaimaiNetStatus(false), { wrapper })
    expect(reopened.result.current[server]).toEqual({ maintenance: false, until: null })
  })

  it("drops a maintenance answer fetched just after the window, from a backend whose clock is behind the viewer's", () => {
    at('2026-12-05T17:01:00Z') // 02:01 JST for the viewer, still 01:59 for the backend
    probed('maintenance')
    const { result } = renderHook(() => useMaimaiNetStatus(false), { wrapper })
    expect(result.current.intl).toEqual({ maintenance: false, until: null })
  })

  it('keeps maintenance the probe reported a few minutes after the window', () => {
    at('2026-12-05T17:05:00Z') // 02:05 JST
    probed('maintenance')
    const { result } = renderHook(() => useMaimaiNetStatus(false), { wrapper })
    expect(result.current.intl).toEqual({ maintenance: true, until: null })
  })
})

describe('isMaimaiNetInMaintenance', () => {
  it("is true inside the server's daily window without asking the backend", async () => {
    at('2026-12-05T16:30:00Z') // 01:30 JST
    const fetchQuery = vi.spyOn(queryClient, 'fetchQuery')
    await expect(isMaimaiNetInMaintenance(queryClient, 'intl')).resolves.toBe(true)
    expect(fetchQuery).not.toHaveBeenCalled()
  })

  it('asks the backend outside it', async () => {
    at('2026-12-05T16:30:00Z') // 01:30 JST, outside the Japanese window
    probed('ok', 'maintenance')
    await expect(isMaimaiNetInMaintenance(queryClient, 'jp')).resolves.toBe(true)
    probed('ok', 'ok')
    await expect(isMaimaiNetInMaintenance(queryClient, 'jp')).resolves.toBe(false)
  })

  it('does not count a maintenance answer cached inside the window once the window ends', async () => {
    at('2026-12-05T16:58:00Z') // 01:58 JST
    probed('maintenance')
    at('2026-12-05T17:01:00Z') // 02:01 JST, the cached answer is still fresh
    const fetchQuery = vi.spyOn(queryClient, 'fetchQuery')
    await expect(isMaimaiNetInMaintenance(queryClient, 'intl')).resolves.toBe(false)
    expect(fetchQuery).toHaveBeenCalled()
  })
})