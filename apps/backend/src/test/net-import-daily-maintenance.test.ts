// The international maimai NET (maimaidx-eng.com) refuses every connection from 1:00 to 2:00 JST each day, and until 4:00 JST on Wednesdays
// (DXRATING-BACKEND-27, meta#99). Every route answered that hour "maimai NET could not be read", the web counted it as
// `unknown_error`, and Sentry reported it. An import that maimai NET did not answer inside its server's daily window
// is that maintenance: NET_MAINTENANCE with the window's end, counted as maintenance, never as an outage.
import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const { request, count, warn } = vi.hoisted(() => ({ request: vi.fn(), count: vi.fn(), warn: vi.fn() }))
vi.mock('undici', async (original) => ({ ...(await original<typeof import('undici')>()), fetch: request }))
vi.mock('@sentry/node', async (original) => {
  const actual = await original<typeof import('@sentry/node')>()
  return { ...actual, metrics: { ...actual.metrics, count }, logger: { ...actual.logger, warn } }
})

import { NetImportFailure } from '../services/functions/fetch-net-records/answer'
import { runNetImport } from '../services/functions/fetch-net-records/run'
import { appRuntime } from '../runtime'

// what undici throws when maimaidx-eng.com refuses the connection
const refused = () =>
  Promise.reject(new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 203.0.113.1:443') }))

/** The failure of an international import that starts at `iso`; only `Date` is fixed, timers stay real */
const importAt = (iso: string) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(iso))
  return appRuntime.runPromise(
    Effect.flip(
      runNetImport(
        'intl',
        { id: 'synthetic-sega-id', password: 'synthetic-password' },
        { kind: 'records', route: 'sse' },
      ),
    ),
  )
}

const failureOutcomes = () =>
  count.mock.calls.filter(([name]) => name === 'net_fetch.failure').map(([, , options]) => options.attributes.outcome)

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('an international import during the daily 1:00 to 2:00 JST maintenance', () => {
  it('answers NET_MAINTENANCE until 2:00 JST when maimai NET refuses the connection', async () => {
    request.mockImplementation(refused)
    // 01:58 JST, the time of a refused connection in production
    const failure = await importAt('2026-12-05T16:58:01Z')
    expect(failure).toBeInstanceOf(NetImportFailure)
    expect(failure).toMatchObject({
      answer: {
        status: 503,
        data: { code: 'NET_MAINTENANCE', retryAfter: '2026-12-05T17:00:00.000Z', retryAfterSeconds: 119 },
        serverImportCode: 'net_maintenance',
      },
    })
    expect(failureOutcomes()).toEqual(['maintenance'])
  })

  it('answers NET_MAINTENANCE until 4:00 JST on a Wednesday, when the international window runs longer', async () => {
    request.mockImplementation(refused)
    // 03:34 JST on Wednesday 2026-12-23, inside the weekly overrun seen in production (meta#99)
    const failure = await importAt('2026-12-22T18:34:00Z')
    expect(failure).toBeInstanceOf(NetImportFailure)
    expect(failure).toMatchObject({
      answer: {
        status: 503,
        data: { code: 'NET_MAINTENANCE', retryAfter: '2026-12-22T19:00:00.000Z', retryAfterSeconds: 26 * 60 },
        serverImportCode: 'net_maintenance',
      },
    })
    expect(failureOutcomes()).toEqual(['maintenance'])
  })

  it('stays NET_UNREACHABLE outside the window', async () => {
    request.mockImplementation(refused)
    // 03:34 JST on a Saturday, a refused connection outside the window
    const failure = await importAt('2026-12-04T18:34:00Z')
    expect(failure).toBeInstanceOf(NetImportFailure)
    expect(failure).toMatchObject({ answer: { status: 502, data: { code: 'NET_UNREACHABLE' } } })
    expect(failureOutcomes()).toEqual(['unexpected'])
  })
})