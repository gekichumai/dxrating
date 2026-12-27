import { describe, expect, it } from 'vite-plus/test'
import { MaishiftError } from '../services/maishift/viewer'
import { classifyFailure } from './functions/sentry'
import { mapUpstreamImportError } from './upstream-import-errors'

describe('upstream import answers and Sentry', () => {
  it('leaves out a server without the maishift key (DXRATING-BACKEND-3B)', () => {
    const answer = mapUpstreamImportError(
      new MaishiftError({ message: 'maishift integration is not configured on this server', reason: 'not_configured' }),
    )
    expect(answer.code).toBe('SERVICE_UNAVAILABLE')
    expect(answer.data).toEqual({ reason: 'not_configured' })
    expect(classifyFailure(answer).report).toBe(false)
  })

  it('reports maishift rejecting the key the server has', () => {
    const answer = mapUpstreamImportError(
      new MaishiftError({ message: 'This app is suspended', reason: 'not_configured', status: 403 }),
    )
    expect(answer.data).toEqual({ reason: 'not_configured' })
    expect(classifyFailure(answer).report).toBe(true)
  })

  it('reports other 503 and upstream failures', () => {
    expect(classifyFailure(mapUpstreamImportError({ message: 'maishift API returned 500', status: 500 })).report).toBe(
      true,
    )
    const unavailable = mapUpstreamImportError({ message: 'down', reason: 'upstream_error' })
    expect(classifyFailure(unavailable).report).toBe(true)
  })
})