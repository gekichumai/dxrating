import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { getBaseUrl, setupTestServer, teardownTestServer } from './setup'

// SEGA is never contacted: the probe is replaced; this checks the route, its anonymous access and the 5-minute cache
const { probe } = vi.hoisted(() => ({ probe: vi.fn<(region: 'intl' | 'jp') => 'ok' | 'maintenance' | 'unknown'>() }))
vi.mock('../lib/functions/client', async (original) => {
  const actual = await original<typeof import('../lib/functions/client')>()
  const { Effect } = await import('effect')
  // slow like SEGA, so concurrent requests overlap while the probe is in flight
  return {
    ...actual,
    netGatewayStatusEffect: (region: 'intl' | 'jp') =>
      Effect.sleep('100 millis').pipe(Effect.andThen(Effect.sync(() => probe(region)))),
  }
})

describe('GET /api/v1/io/import/maimai-net/status', () => {
  beforeAll(async () => {
    await setupTestServer()
  })

  afterAll(async () => {
    await teardownTestServer()
  })

  // Each test reads at fixed instants, outside both daily windows unless it says otherwise. The instants only move
  // forward from test to test, so the 5-minute cache never answers from the future
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-05T12:00:00Z')) // 21:00 JST
  })

  afterEach(() => {
    vi.useRealTimers()
    probe.mockReset()
  })

  const read = async () => {
    const response = await fetch(`${getBaseUrl()}/api/v1/io/import/maimai-net/status`)
    expect(response.status).toBe(200)
    return (await response.json()) as Record<'intl' | 'jp', { status: string; checkedAt: string }>
  }

  it('reports each region anonymously and checks SEGA at most once per cache period', async () => {
    probe.mockImplementation((region) => (region === 'intl' ? 'maintenance' : 'ok'))

    const [first, ...concurrent] = await Promise.all(Array.from({ length: 10 }, read))
    for (const response of concurrent) expect(response).toEqual(first)
    expect(first.intl.status).toBe('maintenance')
    expect(first.jp.status).toBe('ok')
    expect(Number.isNaN(Date.parse(first.intl.checkedAt))).toBe(false)

    const second = await read()
    expect(second).toEqual(first)
    expect(probe).toHaveBeenCalledTimes(2)
  })

  // The SEGA ID gateway the probe reads stays up while maimaidx-eng.com refuses connections from 1:00 to 2:00 JST (4:00 on
  // Wednesdays, meta#99), and the probe's answer is cached across a window's edges. The clock only moves forward here.
  it.each([
    ['00:59:59 JST, before the international window', '2026-12-05T15:59:59Z', 'ok', 'ok'],
    ['01:00 JST, the international window starts', '2026-12-05T16:00:00Z', 'maintenance', 'ok'],
    ['01:58 JST', '2026-12-05T16:58:00Z', 'maintenance', 'ok'],
    ['02:00 JST, the international window ends', '2026-12-05T17:00:00Z', 'ok', 'ok'],
    ['04:00 JST, the Japanese window starts', '2026-12-05T19:00:00Z', 'ok', 'maintenance'],
    ['06:59:59 JST', '2026-12-05T21:59:59Z', 'ok', 'maintenance'],
    ['07:00 JST, the Japanese window ends', '2026-12-05T22:00:00Z', 'ok', 'ok'],
    ['03:30 JST on a Wednesday, the international window runs longer', '2026-12-22T18:30:00Z', 'maintenance', 'ok'],
    ['04:00 JST on a Wednesday, both windows change', '2026-12-22T19:00:00Z', 'ok', 'maintenance'],
  ])('at %s, reports the daily window as maintenance while the probe says ok', async (_, iso, intl, jp) => {
    probe.mockReturnValue('ok')
    vi.setSystemTime(new Date(iso))
    const status = await read()
    expect(status.intl.status).toBe(intl)
    expect(status.jp.status).toBe(jp)
  })

  it('reads the window at each request, not at the cached probe', async () => {
    probe.mockReturnValue('ok')
    vi.setSystemTime(new Date('2026-12-23T15:58:00Z')) // 00:58 JST on a Thursday, after the cases above: probed and cached as ok
    expect((await read()).intl.status).toBe('ok')
    vi.setSystemTime(new Date('2026-12-23T16:01:00Z')) // 01:01 JST: the cached probe is still fresh
    const inside = await read()
    expect(inside.intl.status).toBe('maintenance')
    expect(probe).toHaveBeenCalledTimes(2)
  })
})