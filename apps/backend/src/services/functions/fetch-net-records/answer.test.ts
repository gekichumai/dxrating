import { COMMON_ERROR_STATUS_MAP, ORPCError } from '@orpc/server'
import { describe, expect, it } from 'vite-plus/test'
import { NetImportError, NetRequestError } from '../../../lib/functions/client'
import { classifyFailure } from '../../../lib/functions/sentry'
import { netImportFailure, netImportOrpcError } from './answer'

const answer = (error: unknown) => {
  const mapped = netImportOrpcError(netImportFailure(error))
  if (!(mapped instanceof ORPCError)) throw new Error('expected an ORPCError')
  return mapped
}
/** The HTTP status oRPC answers an error code with */
const statusOf = (error: ORPCError<string, unknown>) =>
  COMMON_ERROR_STATUS_MAP[error.code as keyof typeof COMMON_ERROR_STATUS_MAP]

describe('what POST /io/import/maimai-net answers when maimai NET fails', () => {
  it('answers 503 with the maintenance code during SEGA maintenance, and does not report it', () => {
    const net = new NetImportError('NET_MAINTENANCE', 'maimai NET or the SEGA ID login is under maintenance.', {
      step: 'login_page',
    })
    const mapped = answer(net)
    expect(mapped.code).toBe('SERVICE_UNAVAILABLE')
    expect(statusOf(mapped)).toBe(503)
    // outside the daily window (the default context's region and time may be inside it, so only the start is fixed)
    expect(mapped.message).toMatch(/^maimai NET is under maintenance/)
    expect(mapped.data).toMatchObject({ code: 'NET_MAINTENANCE' })
    expect(mapped.cause).toBe(net)
    expect(classifyFailure(mapped)).toEqual({ report: false })
  })

  it('answers 400 when SEGA rejects the login', () => {
    const mapped = answer(new NetImportError('INVALID_CREDENTIALS', 'maimai NET rejected the SEGA ID login.'))
    expect(statusOf(mapped)).toBe(400)
    expect(mapped.data).toEqual({ code: 'INVALID_CREDENTIALS' })
    expect(classifyFailure(mapped)).toEqual({ report: false })
  })

  it("answers 400 LOGIN_RESTRICTED for SEGA's lockout, with a sentence that says to wait", () => {
    const mapped = answer(new NetImportError('LOGIN_RESTRICTED', 'subject to login restrictions'))
    expect(statusOf(mapped)).toBe(400)
    expect(mapped.data).toEqual({ code: 'LOGIN_RESTRICTED' })
    expect(mapped.message).toMatch(/^SEGA is temporarily restricting sign-in/)
    expect(mapped.message).not.toContain('subject to login restrictions')
    expect(classifyFailure(mapped)).toEqual({ report: false })
  })

  it('answers 422 for an account without a usable Aime card', () => {
    const mapped = answer(new NetImportError('AIME_CARD_UNAVAILABLE', 'No usable Aime card.'))
    expect(statusOf(mapped)).toBe(422)
    expect(mapped.data).toEqual({ code: 'AIME_CARD_UNAVAILABLE' })
  })

  it("answers 502 with SEGA's error code for its error page, and still reports it with the NET tags", () => {
    const mapped = answer(
      new NetImportError('UNKNOWN_ERROR', 'maimai NET showed its error page (ERROR CODE 200004).', {
        step: 'home',
        netErrorCode: '200004',
      }),
    )
    expect(statusOf(mapped)).toBe(502)
    // a fixed sentence (gekichumai/dxrating-ios#242), with SEGA's error code for support
    expect(mapped.message).toBe(
      'maimai NET could not be read. Try again later. The scores you already imported are safe. (ERROR CODE 200004)',
    )
    expect(mapped.data).toEqual({ code: 'UNKNOWN_ERROR', netErrorCode: '200004' })
    expect(classifyFailure(mapped)).toEqual({
      report: true,
      tags: { 'net.code': 'UNKNOWN_ERROR', 'net.step': 'home', 'net.error_code': '200004' },
    })
  })

  it('answers 502 when maimai NET cannot be reached, without the transport error text', () => {
    const mapped = answer(
      new NetRequestError({
        operation: 'request maimai NET',
        cause: new Error('connect ECONNREFUSED 203.0.113.1:443'),
      }),
    )
    expect(statusOf(mapped)).toBe(502)
    expect(mapped.message).toBe(
      'maimai NET could not be read. Try again later. The scores you already imported are safe.',
    )
    expect(mapped.message).not.toContain('ECONNREFUSED')
    expect(mapped.data).toEqual({ code: 'NET_UNREACHABLE' })
  })

  it('never answers with the text of a 500', () => {
    for (const code of [
      'NET_MAINTENANCE',
      'INVALID_CREDENTIALS',
      'LOGIN_RESTRICTED',
      'AIME_CARD_UNAVAILABLE',
      'TOKEN_ERROR',
      'UNKNOWN_ERROR',
      'INTERNAL_ERROR',
    ] as const) {
      const mapped = answer(new NetImportError(code))
      expect(statusOf(mapped)).not.toBe(500)
      expect(mapped.message).not.toMatch(/internal server error/i)
    }
  })

  it('leaves any other failure as it is', () => {
    const other = new Error('database is down')
    expect(netImportOrpcError(netImportFailure(other))).toBe(other)
  })
})