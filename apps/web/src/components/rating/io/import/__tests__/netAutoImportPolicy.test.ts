import { describe, expect, it } from 'vite-plus/test'
import {
  NET_SYNC_POLICY,
  credentialsFingerprint,
  dailyMaintenanceEnd,
  decideNetAutoImport,
  netSyncFailureOf,
  recordNetSyncFailure,
  type NetSyncState,
} from '../netAutoImportPolicy'

const HOUR = 60 * 60 * 1000
const now = Date.UTC(2026, 11, 3, 12, 0) // 21:00 JST, outside the Japanese window
const saved = credentialsFingerprint({ region: 'intl', username: 'synthetic', password: 'old' })

const fail = (failure: Parameters<typeof recordNetSyncFailure>[0]['failure'], state: NetSyncState | null, at = now) =>
  recordNetSyncFailure({ failure, region: 'intl', state, credentials: saved, now: at })

describe('netSyncFailureOf', () => {
  it('reads the import error codes the way the iOS policy does', () => {
    expect(netSyncFailureOf('NET_MAINTENANCE')).toBe('maintenance')
    expect(netSyncFailureOf('INVALID_CREDENTIALS')).toBe('invalidCredentials')
    expect(netSyncFailureOf('LOGIN_RESTRICTED')).toBe('loginRestricted')
    for (const code of ['UNKNOWN_ERROR', 'INTERNAL_ERROR', 'TOKEN_ERROR', 'AIME_CARD_UNAVAILABLE', null]) {
      expect(netSyncFailureOf(code)).toBe('unavailable')
    }
  })
})

describe('decideNetAutoImport', () => {
  const decide = (state: NetSyncState | null, lastSuccess: number | null = null, credentials = saved, at = now) =>
    decideNetAutoImport({ state, lastSuccess, credentials, now: at })

  it('runs with no record, and waits 15 minutes after a success as before', () => {
    expect(decide(null)).toEqual({ run: true })
    expect(decide(null, now - 5 * 60 * 1000)).toEqual({ run: false, reason: 'cooldown', elapsedMs: 5 * 60 * 1000 })
    expect(decide(null, now - NET_SYNC_POLICY.minimumInterval)).toEqual({ run: true })
  })

  it('never tries again after a rejected password, however long ago, until the credentials change', () => {
    const paused = fail('invalidCredentials', null)
    expect(paused).toMatchObject({ pausedForCredentials: true, notBefore: null })
    expect(decide(paused, null, saved, now + 30 * 24 * HOUR)).toEqual({
      run: false,
      reason: 'paused',
      failure: 'invalidCredentials',
    })
    const retyped = credentialsFingerprint({ region: 'intl', username: 'synthetic', password: 'new' })
    expect(decide(paused, null, retyped)).toEqual({ run: true })
  })

  it("pauses on SEGA's lockout too, and says which", () => {
    expect(decide(fail('loginRestricted', null))).toEqual({ run: false, reason: 'paused', failure: 'loginRestricted' })
  })

  it('backs off an hour after an unknown failure, doubling per failure in a row, at most a day', () => {
    let state: NetSyncState | null = null
    const waits: number[] = []
    for (let i = 0; i < 7; i++) {
      state = fail('unavailable', state)
      waits.push(state.notBefore! - now)
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 24, 24].map((hours) => hours * HOUR))
    expect(decide(state, null, saved, now + 23 * HOUR)).toMatchObject({ run: false, reason: 'backoff' })
    // A backoff that has passed replaces the 15-minute interval
    expect(decide(state, now, saved, now + 24 * HOUR)).toEqual({ run: true })
  })

  it('counts failures of other credentials as a fresh start', () => {
    const other = recordNetSyncFailure({
      failure: 'unavailable',
      region: 'intl',
      state: null,
      credentials: 'other',
      now,
    })
    expect(fail('unavailable', other).consecutiveFailures).toBe(1)
  })
})

describe('maintenance', () => {
  it("waits for the end of the Japanese server's daily window plus five minutes", () => {
    const inside = Date.UTC(2026, 11, 2, 20, 30) // 05:30 JST
    const end = Date.UTC(2026, 11, 2, 22, 0) // 07:00 JST
    expect(dailyMaintenanceEnd('jp', inside)).toBe(end)
    // the Japanese server's hours are not the international server's
    expect(dailyMaintenanceEnd('intl', inside)).toBeNull()
    expect(dailyMaintenanceEnd('jp', now)).toBeNull()
    const state = recordNetSyncFailure({
      failure: 'maintenance',
      region: 'jp',
      state: null,
      credentials: saved,
      now: inside,
    })
    expect(state.notBefore).toBe(end + NET_SYNC_POLICY.maintenanceGrace)
  })

  it("waits for the end of the international server's 1:00 to 2:00 JST window plus five minutes", () => {
    const inside = Date.UTC(2026, 11, 5, 16, 58) // 01:58 JST, a refused connection in production
    const end = Date.UTC(2026, 11, 5, 17, 0) // 02:00 JST
    expect(dailyMaintenanceEnd('intl', Date.UTC(2026, 11, 5, 15, 59, 59))).toBeNull()
    expect(dailyMaintenanceEnd('intl', Date.UTC(2026, 11, 5, 16, 0))).toBe(end)
    expect(dailyMaintenanceEnd('intl', inside)).toBe(end)
    expect(dailyMaintenanceEnd('intl', end)).toBeNull()
    const state = recordNetSyncFailure({
      failure: 'maintenance',
      region: 'intl',
      state: null,
      credentials: saved,
      now: inside,
    })
    expect(state.notBefore).toBe(end + NET_SYNC_POLICY.maintenanceGrace)
  })

  it('waits an hour for maintenance outside a known window', () => {
    expect(fail('maintenance', null).notBefore).toBe(now + HOUR)
  })
})