import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import * as Sentry from '@sentry/node'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { buildSentryOptions, captureWithoutRequest } from './sentry'

afterEach(() => Sentry.close())

// #840 sent rejected comment drafts; Sentry also attaches the request body by itself (`sendDefaultPii`)
it('sends a message without the request body, cookies or user of the request it came from', () => {
  const sent = vi.fn((_event: Sentry.ErrorEvent) => null)
  Sentry.init({ dsn: 'https://public@sentry.invalid/1', defaultIntegrations: false, beforeSend: sent })

  Sentry.withIsolationScope((scope) => {
    scope.setUser({ id: 'user-1', ip_address: '203.0.113.9' })
    scope.addEventProcessor((event) => ({
      ...event,
      request: { data: '{"content":"the draft"}', cookies: { session: 'secret' } },
    }))
    captureWithoutRequest('Comment rejected', { level: 'info', extra: { categories: ['spam'] } })
  })

  const event = sent.mock.calls[0][0]
  expect(event).toMatchObject({ message: 'Comment rejected', level: 'info', extra: { categories: ['spam'] } })
  expect(event.request).toBeUndefined()
  expect(event.user).toBeUndefined()
})
it('keeps the text of a new comment out of every event of its request, and other bodies in', async () => {
  const bodies: Record<string, unknown> = {}
  Sentry.init(
    buildSentryOptions('test', {
      dsn: 'https://public@sentry.invalid/1',
      beforeSend: (event) => {
        bodies[event.message!] = event.request?.data
        return null
      },
      beforeSendTransaction: () => null,
    }),
  )
  const server = createServer((req, res) => {
    // Sentry copies the chunks a 'data' listener is given
    req
      .on('data', () => {})
      .on('end', () => {
        Sentry.captureMessage(req.url!)
        res.end()
      })
  }).listen(0)
  try {
    const origin = `http://localhost:${(server.address() as AddressInfo).port}`
    for (const path of ['/api/v1/comments', '/api/v1/aliases'])
      await fetch(origin + path, { method: 'POST', body: '{"content":"the draft"}' })
  } finally {
    server.close()
  }
  expect(bodies).toEqual({ '/api/v1/comments': undefined, '/api/v1/aliases': '{"content":"the draft"}' })
})