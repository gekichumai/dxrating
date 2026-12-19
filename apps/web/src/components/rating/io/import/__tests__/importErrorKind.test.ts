import { ORPCError, createORPCErrorFromMalformedResponse } from '@orpc/client'
import { describe, expect, it } from 'vitest'
import { CloudImportHttpError, ImportAlreadyRunningError, ServerImportFailedError } from '@/models/scores/cloudImports'
import { NetImportError } from '../netImportErrorFeedback'
import { importErrorKindOf } from '../importErrorKind'

describe('importErrorKindOf', () => {
  it('names built-in errors by their name', () => {
    expect(importErrorKindOf(new TypeError('Failed to fetch'))).toEqual({ error_kind: 'TypeError' })
    expect(importErrorKindOf(new SyntaxError('Unexpected token < in JSON'))).toEqual({ error_kind: 'SyntaxError' })
    expect(importErrorKindOf(new Error('boom'))).toEqual({ error_kind: 'Error' })
  })

  it('names a DOMException by its name, as an aborted fetch throws it', () => {
    expect(importErrorKindOf(new DOMException('The operation was aborted.', 'AbortError'))).toEqual({
      error_kind: 'AbortError',
    })
    expect(importErrorKindOf(new DOMException('signal timed out', 'TimeoutError'))).toEqual({
      error_kind: 'TimeoutError',
    })
  })

  it('names the app error classes by the name they set, which minification keeps', () => {
    expect(importErrorKindOf(new ServerImportFailedError('INTERNAL_ERROR', null))).toEqual({
      error_kind: 'ServerImportFailedError',
    })
    expect(importErrorKindOf(new ImportAlreadyRunningError(null))).toEqual({ error_kind: 'ImportAlreadyRunningError' })
    // NetImportError sets no name of its own; its code goes in `error_code`
    expect(importErrorKindOf(new NetImportError('UNKNOWN_ERROR'))).toEqual({ error_kind: 'Error' })
  })

  it('gives an ORPCError with a common code and a CloudImportHttpError their HTTP status', () => {
    expect(importErrorKindOf(new ORPCError('SERVICE_UNAVAILABLE'))).toEqual({
      error_kind: 'ORPCError',
      error_status: 503,
    })
    expect(importErrorKindOf(new ORPCError('UNAUTHORIZED'))).toEqual({ error_kind: 'ORPCError', error_status: 401 })
    // A code of the app's own has no common status: the kind alone
    expect(importErrorKindOf(new ORPCError('IMPORT_IN_PROGRESS'))).toEqual({ error_kind: 'ORPCError' })
    expect(importErrorKindOf(new CloudImportHttpError(502, undefined, null))).toEqual({
      error_kind: 'CloudImportHttpError',
      error_status: 502,
    })
  })

  it('reports a response that was not oRPC’s as a MalformedResponseError with its status', () => {
    const error = createORPCErrorFromMalformedResponse({
      response: { status: 502, headers: {}, body: 'Bad gateway for player-1234' },
    })
    expect(importErrorKindOf(error)).toEqual({ error_kind: 'MalformedResponseError', error_status: 502 })
  })

  it('reports thrown non-errors as non_error', () => {
    for (const thrown of ['NET said no to player-1234', 42, null, undefined, { message: 'player-1234' }]) {
      expect(importErrorKindOf(thrown)).toEqual({ error_kind: 'non_error' })
    }
  })

  it('never reports the message, even through a name that is not an identifier', () => {
    const error = new Error('signed in as player-1234')
    error.name = 'Failed for player-1234 at https://maimaidx.jp/'
    expect(importErrorKindOf(error)).toEqual({ error_kind: 'unnamed_error' })
    expect(JSON.stringify(importErrorKindOf(new TypeError('signed in as player-1234')))).not.toContain('player-1234')
  })
})