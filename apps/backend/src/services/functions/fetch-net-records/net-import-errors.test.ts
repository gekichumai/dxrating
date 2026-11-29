import { describe, expect, it } from 'vitest'
import { SUPPORTED_LOCALES } from '@gekichumai/api-contract'
import { NetImportError, NetRequestError } from '../../../lib/functions/client'
import { netImportFailure, netMaintenanceWindow } from './net-import-errors'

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

describe('netImportFailure', () => {
  const now = jst('2026-11-30T05:26:00')

  it('answers maintenance with its end inside the daily window', () => {
    const failure = netImportFailure(new NetImportError('NET_MAINTENANCE'), { region: 'jp', now, locale: 'ja' })
    expect(failure?.error.code).toBe('SERVICE_UNAVAILABLE')
    expect(failure?.error.data).toEqual({
      reason: 'NET_MAINTENANCE',
      retryAfter: '2026-11-29T22:00:00.000Z',
      retryAfterSeconds: 94 * 60,
    })
    expect(failure?.retryAfterSeconds).toBe(94 * 60)
    expect(failure?.error.message).toBe(
      'maimai NETは日本時間7:00までメンテナンス中です。終了後にもう一度お試しください。',
    )
  })

  it('answers maintenance without an end outside the window and on International', () => {
    for (const [region, at] of [
      ['jp', jst('2026-11-30T14:30:00')],
      ['intl', now],
    ] as const) {
      const failure = netImportFailure(new NetImportError('NET_MAINTENANCE'), { region, now: at, locale: null })
      expect(failure?.error.data).toEqual({ reason: 'NET_MAINTENANCE' })
      expect(failure?.retryAfterSeconds).toBeUndefined()
      expect(failure?.error.message).toBe('maimai NET is under maintenance. Try again after it ends.')
    }
  })

  it.each([
    [
      new NetImportError('INVALID_CREDENTIALS', 'The SEGA ID fixture is incorrect'),
      'BAD_REQUEST',
      'INVALID_CREDENTIALS',
    ],
    [new NetImportError('AIME_CARD_UNAVAILABLE'), 'UNPROCESSABLE_CONTENT', 'AIME_CARD_UNAVAILABLE'],
    [new NetImportError('TOKEN_ERROR'), 'BAD_GATEWAY', 'NET_UNAVAILABLE'],
    [new NetImportError('UNKNOWN_ERROR', 'maimai NET answered 500'), 'BAD_GATEWAY', 'NET_UNAVAILABLE'],
    [new NetImportError('INTERNAL_ERROR', 'failed to parse record page'), 'BAD_GATEWAY', 'NET_UNAVAILABLE'],
    [
      new NetRequestError({ operation: 'request', cause: new Error('socket hang up') }),
      'BAD_GATEWAY',
      'NET_UNAVAILABLE',
    ],
  ])('maps %s to %s %s, with a fixed sentence', (error, code, reason) => {
    const failure = netImportFailure(error, { region: 'jp', now, locale: 'en' })
    expect(failure?.error.code).toBe(code)
    expect(failure?.error.data).toEqual({ reason })
    expect(failure?.error.message).not.toContain('fixture')
    expect(failure?.error.message).not.toContain('socket')
    expect(failure?.error.cause).toBe(error)
  })

  it('leaves failures that are not about maimai NET alone', () => {
    expect(netImportFailure(new Error('database down'), { region: 'jp', now, locale: 'en' })).toBeNull()
  })

  it('has a sentence in every language DXRating supports', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const error of [
        new NetImportError('NET_MAINTENANCE'),
        new NetImportError('INVALID_CREDENTIALS'),
        new NetImportError('AIME_CARD_UNAVAILABLE'),
        new NetImportError('UNKNOWN_ERROR'),
      ]) {
        const inside = netImportFailure(error, { region: 'jp', now, locale })
        expect(inside?.error.message, `${locale} ${error.code}`).toMatch(/\S/)
        expect(inside?.error.message).not.toContain('{time}')
        if (error.code === 'NET_MAINTENANCE') expect(inside?.error.message).toContain('7:00')
      }
    }
  })
})