import { ORPCError } from '@orpc/server'
import { describe, expect, it } from 'vitest'
import { SUPPORTED_LOCALES } from '@gekichumai/api-contract'
import { NetImportError, NetRequestError } from '../../../lib/functions/client'
import { netImportFailure, netImportOrpcError, netMaintenanceWindow } from './answer'

const jst = (iso: string) => new Date(`${iso}+09:00`)

describe('netMaintenanceWindow', () => {
  it('is 4:00 to 7:00 JST on the Japanese server, start included, end not', () => {
    expect(netMaintenanceWindow('jp', jst('2026-11-30T03:59:59'))).toBeNull()
    expect(netMaintenanceWindow('jp', jst('2026-11-30T04:00:00'))).toEqual({
      start: jst('2026-11-30T04:00:00'),
      end: jst('2026-11-30T07:00:00'),
    })
    expect(netMaintenanceWindow('jp', jst('2026-11-30T05:26:00'))?.end).toEqual(jst('2026-11-30T07:00:00'))
    expect(netMaintenanceWindow('jp', jst('2026-11-30T06:59:59'))).not.toBeNull()
    expect(netMaintenanceWindow('jp', jst('2026-11-30T07:00:00'))).toBeNull()
    // the first day of a month and of a year, where the UTC date is the day before
    expect(netMaintenanceWindow('jp', jst('2027-01-01T04:30:00'))?.start).toEqual(jst('2027-01-01T04:00:00'))
  })

  it('has no window on the international server', () => {
    for (const hour of ['01', '04', '05', '06']) {
      expect(netMaintenanceWindow('intl', jst(`2026-11-30T${hour}:30:00`))).toBeNull()
    }
  })
})

describe('the answer to a NET failure, in the request language and with the window', () => {
  const now = jst('2026-11-30T05:26:00')
  const answer = (error: unknown, context: Parameters<typeof netImportFailure>[1]) => {
    const mapped = netImportOrpcError(netImportFailure(error, context))
    return mapped instanceof ORPCError ? mapped : null
  }

  it('answers maintenance with its end inside the daily window', () => {
    const failure = answer(new NetImportError('NET_MAINTENANCE'), { region: 'jp', now, locale: 'ja' })
    expect(failure?.code).toBe('SERVICE_UNAVAILABLE')
    expect(failure?.data).toEqual({
      code: 'NET_MAINTENANCE',
      retryAfter: '2026-11-29T22:00:00.000Z',
      retryAfterSeconds: 94 * 60,
    })
    expect(failure?.message).toBe('maimai NETは日本時間7:00までメンテナンス中です。終了後にもう一度お試しください。')
  })

  it('answers maintenance without an end outside the window and on International', () => {
    for (const [region, at] of [
      ['jp', jst('2026-11-30T14:30:00')],
      ['intl', now],
    ] as const) {
      const failure = answer(new NetImportError('NET_MAINTENANCE'), { region, now: at, locale: null })
      expect(failure?.data).toEqual({ code: 'NET_MAINTENANCE' })
      expect(failure?.message).toBe('maimai NET is under maintenance. Try again after it ends.')
    }
  })

  it.each([
    [
      new NetImportError('INVALID_CREDENTIALS', 'The SEGA ID fixture is incorrect'),
      'BAD_REQUEST',
      'INVALID_CREDENTIALS',
    ],
    [
      new NetImportError('LOGIN_RESTRICTED', 'The SEGA ID fixture is subject to login restrictions'),
      'BAD_REQUEST',
      'LOGIN_RESTRICTED',
    ],
    [new NetImportError('AIME_CARD_UNAVAILABLE'), 'UNPROCESSABLE_CONTENT', 'AIME_CARD_UNAVAILABLE'],
    [new NetImportError('TOKEN_ERROR'), 'BAD_GATEWAY', 'TOKEN_ERROR'],
    [new NetImportError('UNKNOWN_ERROR', 'maimai NET answered 500'), 'BAD_GATEWAY', 'UNKNOWN_ERROR'],
    [new NetImportError('INTERNAL_ERROR', 'failed to parse record page'), 'BAD_GATEWAY', 'INTERNAL_ERROR'],
    [
      new NetRequestError({ operation: 'request', cause: new Error('socket hang up') }),
      'BAD_GATEWAY',
      'NET_UNREACHABLE',
    ],
  ])('maps %s to %s %s, with a fixed sentence', (error, status, code) => {
    const failure = answer(error, { region: 'jp', now, locale: 'en' })
    expect(failure?.code).toBe(status)
    expect(failure?.data).toEqual({ code })
    expect(failure?.message).not.toContain('fixture')
    expect(failure?.message).not.toContain('socket')
    expect(failure?.cause).toBe(error)
  })

  it('leaves failures that are not about maimai NET alone', () => {
    const other = new Error('database down')
    expect(netImportOrpcError(netImportFailure(other, { region: 'jp', now, locale: 'en' }))).toBe(other)
  })

  it('has a sentence in every language DXRating supports', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const error of [
        new NetImportError('NET_MAINTENANCE'),
        new NetImportError('INVALID_CREDENTIALS'),
        new NetImportError('LOGIN_RESTRICTED'),
        new NetImportError('AIME_CARD_UNAVAILABLE'),
        new NetImportError('UNKNOWN_ERROR'),
      ]) {
        const inside = answer(error, { region: 'jp', now, locale })
        expect(inside?.message, `${locale} ${error.code}`).toMatch(/\S/)
        expect(inside?.message).not.toContain('{time}')
      }
      expect(answer(new NetImportError('NET_MAINTENANCE'), { region: 'jp', now, locale })?.message).toContain('7:00')
    }
  })
})