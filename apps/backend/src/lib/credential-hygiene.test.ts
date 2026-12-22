import { credentials } from '@gekichumai/api-contract'
import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { describe, expect, it } from 'vite-plus/test'
import { z } from 'zod'
import {
  credentialRoutesOf,
  FILTERED,
  holdCredentials,
  isCredentialPath,
  isNetCredentialPath,
  scrubAnalyticsEvent,
  scrubbingLogger,
  scrubSentryBreadcrumb,
  scrubSentryEvent,
  scrubSentryLog,
  scrubUrl,
  scrubValue,
} from './credential-hygiene'

describe('credential hygiene', () => {
  it('knows the credential routes', () => {
    for (const path of [
      '/functions/fetch-net-records/v0',
      '/functions/fetch-net-records/v1/jp',
      '/api/v1/io/import/maimai-net',
      '/api/v1/saves/dsav_x/imports/maimai-net',
    ]) {
      expect(isNetCredentialPath(path), path).toBe(true)
    }
    for (const path of [
      '/api/v1/io/import/lxns/start',
      '/api/v1/io/import/lxns/complete',
      '/api/v1/io/import/lxns/oauth_callback',
      // LXNS routes added without a `credentials` mark
      '/api/v1/io/import/lxns',
      '/api/v1/io/import/lxns/personal',
      '/api/v1/saves/dsav_x/imports/lxns',
      '/api/auth/sign-in/email',
    ]) {
      expect(isCredentialPath(path), path).toBe(true)
      expect(isNetCredentialPath(path), path).toBe(false)
    }
    expect(isCredentialPath('/api/v1/saves/dsav_x/client-imports')).toBe(false)
    expect(isCredentialPath('/api/v1/io/import/maimai-net/status')).toBe(false)
  })

  it('makes every procedure that takes a credential field a credential route', () => {
    const contract = {
      login: oc
        .meta(openapi({ method: 'POST', path: '/login' }))
        .input(z.object({ account: z.object({ apiToken: z.string() }).optional() })),
      search: oc.meta(openapi({ method: 'GET', path: '/search' })).input(z.object({ query: z.string() })),
      stored: oc.meta(openapi({ method: 'POST', path: '/stored' }), credentials('sega')),
      personal: oc.meta(openapi({ method: 'POST', path: '/personal' })).input(z.object({ apiKey: z.string() })),
      // #501: an OAuth completion outside the LXNS routes, taking the code and state
      complete: oc
        .meta(openapi({ method: 'POST', path: '/oauth/complete' }))
        .input(z.object({ code: z.string(), state: z.string() })),
      upload: oc
        .meta(openapi({ method: 'POST', path: '/upload' }))
        .input(z.object({ idempotencyKey: z.string(), clientProfileKey: z.string() })),
    }
    expect(credentialRoutesOf(contract)).toEqual([
      { template: '/api/v1/login', kind: 'secret' },
      { template: '/api/v1/stored', kind: 'sega' },
      { template: '/api/v1/personal', kind: 'secret' },
      { template: '/api/v1/oauth/complete', kind: 'secret' },
    ])
  })

  it('replaces credential keys everywhere, and the SEGA ID keys on the NET routes only', () => {
    const value = {
      id: 'sega',
      nested: { Password: 'p', access_token: 'a', refreshToken: 'r', Authorization: 'Bearer x', cookie: 'c' },
      list: [{ segaId: 's' }],
    }
    expect(scrubValue(value)).toEqual({
      id: 'sega',
      nested: {
        Password: FILTERED,
        access_token: FILTERED,
        refreshToken: FILTERED,
        Authorization: FILTERED,
        cookie: FILTERED,
      },
      list: [{ segaId: FILTERED }],
    })
    expect(scrubValue(value, { netRoute: true }).id).toBe(FILTERED)
  })

  it('replaces the values of running requests in any string, errors included', () => {
    const release = holdCredentials(['held-sega-id', 'held-password', 'ab'])
    try {
      const error = scrubValue(new Error('login failed for held-sega-id with held-password'))
      expect(error.message).toBe(`login failed for ${FILTERED} with ${FILTERED}`)
      expect(error.stack).not.toContain('held-password')
      // too short to be matched by value
      expect(scrubValue('ab cd')).toBe('ab cd')
    } finally {
      release()
    }
  })

  it('drops the request body and cookies of a Sentry event on a credential route', () => {
    const event = scrubSentryEvent({
      request: {
        url: 'https://miruku.dxrating.net/functions/fetch-net-records/v1/jp',
        data: '{"id":"x","password":"y"}',
        cookies: { dxrating_session: 'z' },
        headers: { cookie: 'dxrating_session=z', 'user-agent': 'ua' },
      },
      contexts: { parameters: { id: 'x', region: 'jp' } },
      breadcrumbs: [
        { message: 'm', data: { password: 'y', url: '/api/v1/io/import/lxns/oauth_callback?code=c&state=s' } },
      ],
    })
    expect(event.request).toEqual({
      url: 'https://miruku.dxrating.net/functions/fetch-net-records/v1/jp',
      headers: { cookie: FILTERED, 'user-agent': 'ua' },
    })
    expect(event.contexts).toEqual({ parameters: { id: FILTERED, region: 'jp' } })
    expect(event.breadcrumbs[0]!.data).toEqual({
      password: FILTERED,
      url: `/api/v1/io/import/lxns/oauth_callback?code=${FILTERED}&state=${FILTERED}`,
    })
    // elsewhere the body stays, without its credential keys
    const other = scrubSentryEvent({ request: { url: 'https://x/api/v1/tags', data: { name: 't', password: 'p' } } })
    expect(other.request.data).toEqual({ name: 't', password: FILTERED })
  })

  it('drops the message of a JSON parse error on a credential route, which quotes the body', () => {
    const exception = () => ({
      values: [
        { type: 'SyntaxError', value: `Unexpected token ''', ..."password":'pw7leak'}" is not valid JSON` },
        { type: 'Error', value: 'outer' },
      ],
    })
    const event = scrubSentryEvent({
      request: { url: 'https://miruku.dxrating.net/functions/fetch-net-records/v0' },
      exception: exception(),
    })
    expect(event.exception.values).toEqual([
      { type: 'SyntaxError', value: FILTERED },
      { type: 'Error', value: 'outer' },
    ])
    const other = scrubSentryEvent({ request: { url: 'https://x/api/v1/tags' }, exception: exception() })
    expect(other.exception.values[0]!.value).toContain('is not valid JSON')
  })

  it('scrubs breadcrumbs, URLs, analytics events and logger calls', () => {
    expect(scrubSentryBreadcrumb({ data: { Authorization: 'Bearer t' } }).data).toEqual({ Authorization: FILTERED })
    expect(scrubUrl('/cb?code=abc&x=1')).toBe(`/cb?code=${FILTERED}&x=1`)
    expect(scrubAnalyticsEvent({ properties: { password: 'p', tool: 't' } })).toEqual({
      properties: { password: FILTERED, tool: 't' },
    })
    const calls: unknown[][] = []
    const logger = scrubbingLogger(
      { set: (...args: unknown[]) => calls.push(args), getContext: () => ({ ok: true }) },
      { netRoute: true },
    )
    logger.set({ body: { id: 'sega', password: 'p', region: 'jp' } })
    expect(calls).toEqual([[{ body: { id: FILTERED, password: FILTERED, region: 'jp' } }]])
    expect(logger.getContext()).toEqual({ ok: true })
  })

  it('scrubs the token of a mailed password reset link, a path segment, from events, transactions, spans and logs', () => {
    const link =
      '/api/auth/reset-password/RESETTOKEN123?callbackURL=https%3A%2F%2Fdxrating.net%2Faccount%2Freset-password'
    const event = scrubSentryEvent({
      transaction: 'GET /api/auth/reset-password/RESETTOKEN123',
      request: { url: `https://miruku.dxrating.net${link}` },
      contexts: { trace: { data: { 'http.target': link, 'url.path': '/api/auth/reset-password/RESETTOKEN123' } } },
      spans: [{ description: `GET ${link}`, data: { 'http.route': '/api/auth/reset-password/RESETTOKEN123' } }],
      breadcrumbs: [{ message: `GET https://miruku.dxrating.net${link} 302` }],
    })
    expect(JSON.stringify(event)).not.toContain('RESETTOKEN123')
    expect(event.transaction).toBe(`GET /api/auth/reset-password/${FILTERED}`)
    expect(event.request.url).toMatch(
      /^https:\/\/miruku\.dxrating\.net\/api\/auth\/reset-password\/\[Filtered\]\?callbackURL=/,
    )
    expect(
      scrubSentryLog({ message: 'request', attributes: { path: '/api/auth/reset-password/RESETTOKEN123' } }),
    ).toEqual({ message: 'request', attributes: { path: `/api/auth/reset-password/${FILTERED}` } })
    // The route that sets the password takes the token in its body, never in the path
    expect(scrubUrl('/api/auth/reset-password')).toBe('/api/auth/reset-password')
  })

  it('drops the parameters of a failed drizzle query, which Better Auth errors carry whole', () => {
    const error = new Error('Failed query: select "id" from "user" where "email" = $1\nparams: leak@example.com,x')
    error.stack = `Error: ${error.message}\n    at query (/app/node_modules/drizzle-orm/pg-core/session.js:1:1)`
    const scrubbed = scrubValue(error)
    expect(scrubbed.message).toBe(`Failed query: select "id" from "user" where "email" = $1\nparams: ${FILTERED}`)
    expect(scrubbed.stack).not.toContain('leak@example.com')
    expect(scrubbed.stack).toContain('at query (')
  })

  it('scrubs credential query parameters in span data, trace data and breadcrumb queries', () => {
    const callback = '/api/v1/io/import/lxns/oauth_callback?code=OAUTHCODE&state=STATEVAL'
    const event = scrubSentryEvent({
      transaction: 'GET /api/v1/io/import/lxns/oauth_callback',
      request: { url: `https://miruku.dxrating.net${callback}` },
      contexts: {
        trace: {
          data: {
            'http.target': callback,
            'http.url': `https://miruku.dxrating.net${callback}`,
            'url.full': `https://miruku.dxrating.net${callback}`,
          },
        },
      },
      spans: [
        {
          description: 'GET https://maimaidx-eng.com/maimai-mobile/?ssid=SECRETSESSION123',
          data: {
            'url.full': 'https://maimaidx-eng.com/maimai-mobile/?ssid=SECRETSESSION123',
            'url.query': '?ssid=SECRETSESSION123',
            'http.query': 'ssid=SECRETSESSION123',
          },
        },
      ],
    })
    const text = JSON.stringify(event)
    for (const secret of ['OAUTHCODE', 'STATEVAL', 'SECRETSESSION123']) expect(text).not.toContain(secret)
    expect(event.contexts.trace.data['http.target']).toBe(
      `/api/v1/io/import/lxns/oauth_callback?code=${FILTERED}&state=${FILTERED}`,
    )
    expect(event.spans[0]!.data['url.query']).toBe(`?ssid=${FILTERED}`)

    const crumb = scrubSentryBreadcrumb({
      data: { url: 'https://maimaidx-eng.com/maimai-mobile/', 'http.query': '?ssid=SECRETSESSION123' },
    })
    expect(crumb.data).toEqual({ url: 'https://maimaidx-eng.com/maimai-mobile/', 'http.query': `?ssid=${FILTERED}` })
    // a parameter merely ending in a credential name stays
    expect(scrubUrl('/x?zipcode=1&ssid=a')).toBe(`/x?zipcode=1&ssid=${FILTERED}`)
  })

  it('scrubs maishift PKCE codeVerifier, x-api-key header, and maishift credential routes', () => {
    const scrubbed = scrubValue({
      codeVerifier: 'SECRET-PKCE-VERIFIER',
      'x-api-key': 'SECRET-MAISHIFT-API-KEY',
      query: '?code_verifier=VERIFIER123&handle=alice',
    })
    expect(scrubbed).toEqual({
      codeVerifier: FILTERED,
      'x-api-key': FILTERED,
      query: `?code_verifier=${FILTERED}&handle=alice`,
    })

    const event = scrubSentryEvent({
      transaction: 'POST /api/v1/io/import/maishift/complete',
      request: {
        url: 'https://miruku.dxrating.net/api/v1/io/import/maishift/complete?code=C1&state=S1&code_verifier=V1',
        headers: { 'x-api-key': 'SECRET-API-KEY' },
        data: { code: 'C1', state: 'S1', codeVerifier: 'V1' },
      },
    })
    const serialized = JSON.stringify(event)
    expect(serialized).not.toContain('SECRET-API-KEY')
    expect(serialized).not.toContain('V1')
    expect(serialized).not.toContain('C1')
  })

  it('scrubs Diving-Fish and Kamaitachi OAuth callback paths and credentials', () => {
    for (const path of [
      '/api/v1/io/import/diving-fish/complete',
      '/api/v1/io/import/diving-fish/oauth_callback',
      '/api/v1/io/import/diving-fish/start',
      '/api/v1/saves/dsav_x/imports/diving-fish',
      '/api/v1/io/import/kamaitachi/complete',
      '/api/v1/io/import/kamaitachi/oauth_callback',
      '/api/v1/io/import/kamaitachi/start',
      '/api/v1/saves/dsav_x/imports/kamaitachi',
    ]) {
      expect(isCredentialPath(path), path).toBe(true)
    }

    const cbUrl = scrubUrl('/api/v1/io/import/kamaitachi/oauth_callback?code=TACHICODE&context=CTXVAL')
    expect(cbUrl).not.toContain('TACHICODE')

    const event = scrubSentryEvent({
      transaction: 'POST /api/v1/io/import/diving-fish/complete',
      request: {
        url: 'https://miruku.dxrating.net/api/v1/io/import/diving-fish/complete?code=DFCODE&state=DFSTATE',
        data: { code: 'DFCODE', state: 'DFSTATE', access_token: 'DFAT' },
      },
    })
    const serialized = JSON.stringify(event)
    expect(serialized).not.toContain('DFCODE')
    expect(serialized).not.toContain('DFSTATE')
    expect(serialized).not.toContain('DFAT')
  })
})