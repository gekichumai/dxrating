import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
})