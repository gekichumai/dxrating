import { ORPCError } from '@orpc/client'
import { describe, expect, it } from 'vite-plus/test'
import { CloudImportHttpError, ServerImportFailedError } from '@/models/scores/cloudImports'
import { NetImportError } from '../netImportErrorFeedback'
import { classifyNetImportFailure, NetImportStreamProgress, streamStepOf } from '../netImportFailure'

const noEvents = new NetImportStreamProgress(0)
const afterReady = (() => {
  const progress = new NetImportStreamProgress(0)
  progress.record('ready')
  return progress
})()

describe('classifyNetImportFailure', () => {
  it.each(['fetch', 'server_import'] as const)(
    'calls a TypeError before any stream event in the %s step a connect-phase network error',
    (step) => {
      expect(classifyNetImportFailure(new TypeError('Failed to fetch'), step, noEvents)).toEqual({
        error_code: 'network_error',
        network_failure: true,
        error_kind: 'TypeError',
        fetch_target: step === 'fetch' ? 'fetch-net-records' : 'cloud-import',
        fetch_phase: 'connect',
      })
    },
  )

  it.each(['fetch', 'server_import'] as const)(
    'calls a TypeError after a stream event in the %s step a stream break',
    (step) => {
      expect(classifyNetImportFailure(new TypeError('The import stream closed early'), step, afterReady)).toMatchObject(
        {
          error_code: 'network_error',
          network_failure: true,
          fetch_phase: 'stream',
        },
      )
    },
  )

  it('calls an error status the response phase, not connect, and not a network error', () => {
    // The 12-22 event: the route answered 400 before any stream
    expect(classifyNetImportFailure(new CloudImportHttpError(400, undefined, null), 'fetch', noEvents)).toEqual({
      error_code: 'unknown',
      network_failure: false,
      error_kind: 'CloudImportHttpError',
      error_status: 400,
      fetch_target: 'fetch-net-records',
      fetch_phase: 'response',
    })
    expect(classifyNetImportFailure(new ORPCError('SERVICE_UNAVAILABLE'), 'server_import', noEvents)).toMatchObject({
      error_code: 'unknown',
      network_failure: false,
      fetch_phase: 'response',
      error_status: 503,
    })
  })

  it("keeps a route's own code, lowercased, without an error kind", () => {
    expect(classifyNetImportFailure(new NetImportError('NET_MAINTENANCE'), 'fetch', afterReady)).toEqual({
      error_code: 'net_maintenance',
      network_failure: false,
      fetch_target: 'fetch-net-records',
      fetch_phase: 'stream',
    })
  })

  it('is no network error outside a request step, and has no fetch fields there', () => {
    expect(classifyNetImportFailure(new TypeError('x is undefined'), 'normalize', null)).toEqual({
      error_code: 'unknown',
      network_failure: false,
      error_kind: 'TypeError',
    })
  })

  it('reports an unknown server job code as unknown with its kind', () => {
    expect(
      classifyNetImportFailure(new ServerImportFailedError('abandoned', null), 'server_import', afterReady),
    ).toMatchObject({ error_code: 'unknown', error_kind: 'ServerImportFailedError', fetch_phase: 'stream' })
  })
})

describe('NetImportStreamProgress', () => {
  it('counts events, keeps the last step and measures from the request', () => {
    const progress = new NetImportStreamProgress(1000)
    expect(progress.fields(1000)).toEqual({ stream_events_received: 0, stream_last_step: 'none', elapsed_ms: 0 })
    progress.record('ready')
    progress.record(streamStepOf('auth:succeeded'))
    expect(progress.fields(3500.4)).toEqual({
      stream_events_received: 2,
      stream_last_step: 'auth:succeeded',
      elapsed_ms: 2500,
    })
  })

  it('names a step it does not know unknown_state, never the text it received', () => {
    expect(streamStepOf('fetch:music:in-progress:player-1234')).toBe('unknown_state')
    expect(streamStepOf('waiting')).toBe('unknown_state')
    expect(streamStepOf('done')).toBe('done')
    expect(streamStepOf('fetch:music:completed')).toBe('fetch:music:completed')
  })
})