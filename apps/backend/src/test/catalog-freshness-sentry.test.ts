// The catalog freshness loop is woken by whatever callback ran Effect's scheduler, often a request's, so its first
// production event carried a crawler's IP, URL and transaction (DXRATING-BACKEND-31). Its reports must leave from empty
// scopes. This drives the real SDK with the production options and reads the envelope it would send.
import * as Sentry from '@sentry/node'
import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { buildSentryOptions } from '../lib/functions/sentry'
import { catalogFreshness, reportCatalogStale } from '../services/catalog-freshness'

const envelopes: string[] = []

beforeAll(() => {
  Sentry.init(
    buildSentryOptions('test', {
      dsn: 'https://public@o0.ingest.sentry.io/0',
      tracesSampleRate: 1,
      transport: (options) =>
        Sentry.createTransport(options, async (request) => {
          envelopes.push(typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body))
          return { statusCode: 200 }
        }),
    }),
  )
})

afterAll(() => Sentry.close(2000))

type SentEvent = {
  exception?: { values?: Array<{ type?: string }> }
  user?: unknown
  request?: unknown
  transaction?: string
  fingerprint?: string[]
  level?: string
  tags?: Record<string, string>
  contexts?: { trace?: { trace_id?: string } }
}

const sentEvents = (): SentEvent[] =>
  envelopes.flatMap((envelope) =>
    envelope
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as SentEvent)
      .filter((item) => item.exception?.values?.some((value) => value.type === 'CatalogStaleError')),
  )

describe('catalog stale report', () => {
  it("leaves out the request, user and trace of whatever request's context the loop runs in", async () => {
    const freshness = catalogFreshness(new Date('2026-11-27T00:21:25.056Z'), new Date('2026-12-02T21:01:23.883Z'))
    if (freshness.status !== 'stale') throw new Error('expected a stale catalog')

    let requestTraceId = ''
    await Sentry.withIsolationScope(async (isolationScope) => {
      // What the HTTP integration puts on a crawler's request
      isolationScope.setUser({ ip_address: '203.0.113.9' })
      isolationScope.setTransactionName('GET /api/v1/comments')
      isolationScope.setSDKProcessingMetadata({
        normalizedRequest: { method: 'GET', url: 'http://miruku.dxrating.net/api/v1/comments' },
      })
      await Sentry.startSpan({ name: 'GET /api/v1/comments', op: 'http.server' }, async (span) => {
        requestTraceId = span.spanContext().traceId
        await Effect.runPromise(reportCatalogStale(freshness.error))
      })
    })
    await Sentry.flush(2000)

    const events = sentEvents()
    expect(events).toHaveLength(1)
    const event = events[0]!
    expect(event.level).toBe('error')
    expect(event.fingerprint).toEqual(['catalog-stale', 'production-v1'])
    expect(event.tags).toMatchObject({ component: 'catalog-freshness', 'catalog.channel': 'production-v1' })
    expect(event.user).toBeUndefined()
    expect(event.request).toBeUndefined()
    expect(event.transaction).toBeUndefined()
    expect(event.contexts?.trace?.trace_id).not.toBe(requestTraceId)
  })
})