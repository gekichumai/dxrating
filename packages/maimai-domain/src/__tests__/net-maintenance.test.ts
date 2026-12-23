import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  NET_DAILY_MAINTENANCE,
  NET_WEEKLY_OVERRUN,
  netDailyMaintenanceWindow,
  nextNetDailyMaintenanceChange,
} from '../net-maintenance'

/** An instant given as a wall-clock time in Japan */
const jst = (local: string) => Date.parse(`${local}+09:00`)

describe('NET_DAILY_MAINTENANCE', () => {
  it('holds each server’s hours in Japan time', () => {
    expect(NET_DAILY_MAINTENANCE).toEqual({ jp: { start: 4, end: 7 }, intl: { start: 1, end: 2 } })
  })
})

describe('NET_WEEKLY_OVERRUN', () => {
  it('runs the international window until 4:00 JST on Wednesdays, and Japan’s never longer', () => {
    expect(NET_WEEKLY_OVERRUN).toEqual({ intl: { weekday: 3, end: 4 } })
  })
})

describe('netDailyMaintenanceWindow', () => {
  it('runs the international window from 1:00 to 4:00 JST on a Wednesday in Japan', () => {
    // 2026-12-23 is a Wednesday in Japan
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-23T01:00:00'))).toEqual({
      start: jst('2026-12-23T01:00:00'),
      end: jst('2026-12-23T04:00:00'),
    })
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-23T03:48:04'))?.end).toBe(jst('2026-12-23T04:00:00'))
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-23T03:59:59.999'))).not.toBeNull()
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-23T04:00:00'))).toBeNull()
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-23T00:59:59.999'))).toBeNull()
  })

  it('reads the Wednesday in Japan, not in UTC', () => {
    // 17:30 UTC on Tuesday 12-22 is 02:30 JST on Wednesday 12-23
    expect(netDailyMaintenanceWindow('intl', Date.parse('2026-12-22T17:30:00Z'))?.end).toBe(
      Date.parse('2026-12-22T19:00:00Z'),
    )
    // 17:30 UTC on Wednesday 12-23 is 02:30 JST on Thursday 12-24
    expect(netDailyMaintenanceWindow('intl', Date.parse('2026-12-23T17:30:00Z'))).toBeNull()
  })

  it('keeps the other days and the Japanese server as they are', () => {
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-22T02:30:00'))).toBeNull() // Tuesday
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-24T02:30:00'))).toBeNull() // Thursday
    expect(netDailyMaintenanceWindow('jp', jst('2026-12-23T02:30:00'))).toBeNull()
    expect(netDailyMaintenanceWindow('jp', jst('2026-12-23T04:00:00'))?.end).toBe(jst('2026-12-23T07:00:00'))
  })

  it('includes the start of the international 1:00 to 2:00 JST window and not its end', () => {
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-05T00:59:59.999'))).toBeNull()
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-05T01:00:00'))).toEqual({
      start: jst('2026-12-05T01:00:00'),
      end: jst('2026-12-05T02:00:00'),
    })
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-05T01:59:59.999'))?.end).toBe(jst('2026-12-05T02:00:00'))
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-05T02:00:00'))).toBeNull()
  })

  it('includes the start of the Japanese 4:00 to 7:00 JST window and not its end', () => {
    expect(netDailyMaintenanceWindow('jp', jst('2026-12-05T03:59:59.999'))).toBeNull()
    expect(netDailyMaintenanceWindow('jp', jst('2026-12-05T04:00:00'))).toEqual({
      start: jst('2026-12-05T04:00:00'),
      end: jst('2026-12-05T07:00:00'),
    })
    expect(netDailyMaintenanceWindow('jp', jst('2026-12-05T06:59:59.999'))).not.toBeNull()
    expect(netDailyMaintenanceWindow('jp', jst('2026-12-05T07:00:00'))).toBeNull()
  })

  it('keeps the servers’ hours apart', () => {
    expect(netDailyMaintenanceWindow('jp', jst('2026-12-05T01:30:00'))).toBeNull()
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-05T05:30:00'))).toBeNull()
  })

  it('reads the Japanese day, not the UTC one, across midnight and the new year', () => {
    // 16:30 UTC on 12-31 is 01:30 JST on 01-01
    expect(netDailyMaintenanceWindow('intl', Date.parse('2026-12-31T16:30:00Z'))).toEqual({
      start: Date.parse('2026-12-31T16:00:00Z'),
      end: Date.parse('2026-12-31T17:00:00Z'),
    })
    // 23:30 JST is in no window
    expect(netDailyMaintenanceWindow('intl', jst('2026-12-31T23:30:00'))).toBeNull()
  })

  describe('in any time zone of the machine', () => {
    const original = process.env.TZ
    afterEach(() => {
      process.env.TZ = original
    })

    it.each(['Asia/Tokyo', 'Asia/Singapore', 'UTC', 'America/Los_Angeles'])('%s', (zone) => {
      process.env.TZ = zone
      // 01:58 JST is 00:58 in Singapore, 16:58 UTC and 08:58 PST the day before
      const inside = Date.parse('2026-12-05T16:58:00Z')
      expect(netDailyMaintenanceWindow('intl', inside)).toEqual({
        start: Date.parse('2026-12-05T16:00:00Z'),
        end: Date.parse('2026-12-05T17:00:00Z'),
      })
      expect(netDailyMaintenanceWindow('jp', inside)).toBeNull()
      expect(netDailyMaintenanceWindow('jp', Date.parse('2026-12-05T19:00:00Z'))?.end).toBe(
        Date.parse('2026-12-05T22:00:00Z'),
      )
    })
  })
})

describe('nextNetDailyMaintenanceChange', () => {
  it('is the end of the window `now` is in', () => {
    expect(nextNetDailyMaintenanceChange('intl', jst('2026-12-05T01:00:00'))).toBe(jst('2026-12-05T02:00:00'))
    expect(nextNetDailyMaintenanceChange('jp', jst('2026-12-05T06:59:59'))).toBe(jst('2026-12-05T07:00:00'))
  })

  it('is 4:00 JST inside the longer Wednesday window', () => {
    expect(nextNetDailyMaintenanceChange('intl', jst('2026-12-23T01:30:00'))).toBe(jst('2026-12-23T04:00:00'))
    expect(nextNetDailyMaintenanceChange('intl', jst('2026-12-23T04:00:00'))).toBe(jst('2026-12-24T01:00:00'))
  })

  it('is the start of the next window outside one', () => {
    expect(nextNetDailyMaintenanceChange('intl', jst('2026-12-05T00:59:59'))).toBe(jst('2026-12-05T01:00:00'))
    // at the end of today's window, the next change is tomorrow's start
    expect(nextNetDailyMaintenanceChange('intl', jst('2026-12-05T02:00:00'))).toBe(jst('2026-12-06T01:00:00'))
    expect(nextNetDailyMaintenanceChange('jp', jst('2026-12-05T02:00:00'))).toBe(jst('2026-12-05T04:00:00'))
    expect(nextNetDailyMaintenanceChange('jp', jst('2026-12-31T23:00:00'))).toBe(jst('2027-01-01T04:00:00'))
  })
})