import { ORPCError, createORPCErrorFromMalformedResponse } from '@orpc/client'
import { describe, expect, it } from 'vite-plus/test'
import { CloudImportHttpError, ImportAlreadyRunningError, ServerImportFailedError } from '@/models/scores/cloudImports'
import { NetImportError } from '../netImportErrorFeedback'
import { importErrorKindOf, messageFreeErrorOf, hasStackFrames } from '../importErrorKind'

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
describe('messageFreeErrorOf', () => {
  it('keeps the frames under a header that names the kind, even for a message of several lines', () => {
    const error = new TypeError('first line\nsecond line for player-1234')
    error.stack =
      'TypeError: first line\nsecond line for player-1234\n    at fetchNetRecords (https://dxrating.net/assets/a.js:1:2)'

    const copy = messageFreeErrorOf(error, { error_kind: 'TypeError' })

    expect(copy).toMatchObject({ name: 'TypeError', message: 'TypeError' })
    expect(copy.stack).toBe('TypeError\n    at fetchNetRecords (https://dxrating.net/assets/a.js:1:2)')
    expect(Object.keys(copy)).toEqual(['name'])
  })

  it('cuts the exact header, even when a line of the message looks like a frame', () => {
    const error = new Error('upstream down\n    at player-1234 (https://dxrating.net/secret:1:2)')
    error.stack =
      'Error: upstream down\n    at player-1234 (https://dxrating.net/secret:1:2)\n    at fetchNetRecords (https://dxrating.net/assets/a.js:1:2)'

    expect(messageFreeErrorOf(error, { error_kind: 'Error' }).stack).toBe(
      'Error\n    at fetchNetRecords (https://dxrating.net/assets/a.js:1:2)',
    )
  })

  it('drops the header the stack was read with, even after the message changed', () => {
    const error = new TypeError('Failed to fetch player-1234')
    error.stack =
      'TypeError: Failed to fetch player-1234\n    at fetchNetRecords (https://dxrating.net/assets/a.js:1:2)'
    error.message = 'rethrown'

    expect(messageFreeErrorOf(error, { error_kind: 'TypeError' }).stack).toBe(
      'TypeError\n    at fetchNetRecords (https://dxrating.net/assets/a.js:1:2)',
    )
  })

  it('keeps the frames of a stack with no header, even when a frame contains a short message', () => {
    const safari = new Error('a')
    safari.stack =
      'fetchNetRecords@https://dxrating.net/assets/a.js:1:2\nforEach@[native code]\n@https://dxrating.net/assets/a.js:3:4'

    expect(messageFreeErrorOf(safari, { error_kind: 'Error' }).stack).toBe(
      'Error\nfetchNetRecords@https://dxrating.net/assets/a.js:1:2\nforEach@[native code]\n@https://dxrating.net/assets/a.js:3:4',
    )
  })

  it('gives an error whose stack has no frame line a stack of its own under the kind, without its message', () => {
    // Chrome's rejected fetch: the stack is the header alone
    const error = new TypeError('Failed to fetch player-1234')
    error.stack = 'TypeError: Failed to fetch player-1234'

    const stack = messageFreeErrorOf(error, { error_kind: 'TypeError' }).stack ?? ''

    expect(stack.split('\n')[0]).toBe('TypeError')
    expect(stack.split('\n').slice(1).length).toBeGreaterThan(0)
    expect(
      stack
        .split('\n')
        .slice(1)
        .every((line) => /^\s+at |@.*:\d+:\d+$/.test(line)),
    ).toBe(true)
    expect(stack).not.toContain('player-1234')
    expect(stack).not.toContain('Failed to fetch')
    expect(hasStackFrames(error)).toBe(false)
  })

  it('names the status after the kind, in the message and the header', () => {
    const error = new CloudImportHttpError(502, undefined, null, 'bad gateway for player-1234')
    const copy = messageFreeErrorOf(error, { error_kind: 'CloudImportHttpError', error_status: 502 })
    expect(copy.message).toBe('CloudImportHttpError 502')
    expect(copy.stack?.split('\n')[0]).toBe('CloudImportHttpError 502')
    expect(copy.stack).not.toContain('player-1234')
  })

  it('has no stack for a thrown non-Error', () => {
    expect(messageFreeErrorOf('player-1234', { error_kind: 'non_error' })).toMatchObject({
      name: 'non_error',
      message: 'non_error',
      stack: undefined,
    })
  })
})