import { ORPCError } from '@orpc/client'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { ImportAlreadyRunningError, ServerImportFailedError } from '@/models/scores/cloudImports'
import {
  autoProberImportKey,
  decideProberRefresh,
  DivingFishRequestError,
  divingFishAccount,
  forgetProberSource,
  kamaitachiAccount,
  maishiftAccount,
  PROBER_REFRESH_INTERVAL,
  proberAccount,
  proberFailureOf,
  proberRefreshStates,
  recordProberFailure,
  recordProberSuccess,
} from '../proberAutoRefresh'

const HOUR = 60 * 60 * 1000
const T0 = Date.UTC(2026, 11, 3, 12)
const ACCOUNT = divingFishAccount({ username: 'synthetic' })!

afterEach(() => localStorage.clear())

const decide = (now: number, account: string | null = ACCOUNT) =>
  decideProberRefresh({ state: proberRefreshStates['diving-fish'].get(), account, now })

describe('who the refresh on open runs for', () => {
  it('never runs for a visitor who has not imported from the source', () => {
    expect(decide(T0)).toEqual({ run: false, reason: 'notImported' })
  })

  it('never runs for another account than the one imported, nor without one', () => {
    recordProberSuccess('diving-fish', ACCOUNT, T0)
    expect(decide(T0 + 7 * HOUR, divingFishAccount({ username: 'someone-else' }))).toEqual({
      run: false,
      reason: 'notImported',
    })
    expect(decide(T0 + 7 * HOUR, divingFishAccount({ qq: '' }))).toEqual({ run: false, reason: 'notImported' })
  })

  it('reads one Diving-Fish account: a username or a QQ number, not both', () => {
    expect(divingFishAccount({ username: 'a' })).not.toBe(divingFishAccount({ qq: 'a' }))
    expect(divingFishAccount({ username: 'a', qq: '1' })).toBeNull()
    expect(divingFishAccount(null)).toBeNull()
    expect(proberAccount('lxns', 'user-1')).not.toBe(proberAccount('lxns', 'user-2'))
  })

  it('stops after LXNS or maishift is disconnected, until the next import', () => {
    const lxns = proberAccount('lxns', 'user-1')
    recordProberSuccess('lxns', lxns, T0)
    forgetProberSource('lxns')
    expect(decideProberRefresh({ state: proberRefreshStates.lxns.get(), account: lxns, now: T0 + 7 * HOUR })).toEqual({
      run: false,
      reason: 'notImported',
    })

    const ms = maishiftAccount('user-1', { mode: 'oauth', region: 'intl' })!
    recordProberSuccess('maishift', ms, T0)
    forgetProberSource('maishift')
    expect(decideProberRefresh({ state: proberRefreshStates.maishift.get(), account: ms, now: T0 + 7 * HOUR })).toEqual(
      {
        run: false,
        reason: 'notImported',
      },
    )
  })

  it('distinguishes maishift OAuth (per user + region) and public @handle (per handle + region)', () => {
    expect(maishiftAccount(null, { mode: 'oauth', region: 'jp' })).toBeNull()
    expect(maishiftAccount('user-1', { mode: 'oauth', region: 'jp' })).not.toBe(
      maishiftAccount('user-1', { mode: 'oauth', region: 'intl' }),
    )
    expect(maishiftAccount(null, { mode: 'handle', handle: '@alice', region: 'jp' })).toBe(
      maishiftAccount(null, { mode: 'handle', handle: 'alice', region: 'jp' }),
    )
    expect(maishiftAccount(null, { mode: 'handle', handle: 'alice', region: 'jp' })).not.toBe(
      maishiftAccount(null, { mode: 'handle', handle: 'alice', region: 'intl' }),
    )
  })
})

describe('how often it runs', () => {
  it('runs at most once every 6 hours after a success', () => {
    recordProberSuccess('diving-fish', ACCOUNT, T0)
    expect(decide(T0 + 5 * HOUR)).toMatchObject({ run: false, reason: 'cooldown' })
    expect(decide(T0 + PROBER_REFRESH_INTERVAL - 1)).toMatchObject({ run: false, reason: 'cooldown' })
    expect(decide(T0 + PROBER_REFRESH_INTERVAL)).toEqual({ run: true })
  })

  it('backs off 1, 2, 4, 8, 16, 24, 24 hours after failures in a row, and a success clears it', () => {
    recordProberSuccess('diving-fish', ACCOUNT, T0 - 7 * HOUR)
    let now = T0
    const gaps: number[] = []
    for (let i = 0; i < 7; i++) {
      const state = recordProberFailure('diving-fish', ACCOUNT, 'unavailable', now)!
      const until = state.failures!.notBefore!
      gaps.push((until - now) / HOUR)
      expect(decide(until - 1)).toEqual({ run: false, reason: 'backoff', until })
      expect(decide(until)).toEqual({ run: true })
      now = until
    }
    expect(gaps).toEqual([1, 2, 4, 8, 16, 24, 24])

    recordProberSuccess('diving-fish', ACCOUNT, now)
    expect(proberRefreshStates['diving-fish'].get()?.failures).toBeNull()
    expect(decide(now + HOUR)).toMatchObject({ reason: 'cooldown' })
  })

  it('pauses when the source refuses the account, even a month later, until an import succeeds', () => {
    recordProberSuccess('diving-fish', ACCOUNT, T0 - 7 * HOUR)
    recordProberFailure('diving-fish', ACCOUNT, 'invalidCredentials', T0)
    expect(decide(T0 + 30 * 24 * HOUR)).toEqual({ run: false, reason: 'paused', failure: 'invalidCredentials' })
    recordProberSuccess('diving-fish', ACCOUNT, T0 + 31 * 24 * HOUR)
    expect(decide(T0 + 32 * 24 * HOUR)).toEqual({ run: true })
  })

  it('ignores failures before any success, or of another account', () => {
    expect(recordProberFailure('diving-fish', ACCOUNT, 'unavailable', T0)).toBeNull()
    recordProberSuccess('diving-fish', ACCOUNT, T0)
    expect(recordProberFailure('diving-fish', divingFishAccount({ qq: '1' })!, 'unavailable', T0)).toBeNull()
    expect(proberRefreshStates['diving-fish'].get()?.failures).toBeNull()
  })
})

describe('what a failure means for the next refresh', () => {
  it('Diving-Fish: no such player or a privacy setting pause; anything else backs off', () => {
    expect(proberFailureOf('diving-fish', new DivingFishRequestError(400, 'user not exists'))).toBe(
      'invalidCredentials',
    )
    expect(proberFailureOf('diving-fish', new DivingFishRequestError(403, 'privacy'))).toBe('invalidCredentials')
    expect(proberFailureOf('diving-fish', new DivingFishRequestError(502, 'bad gateway'))).toBe('unavailable')
    expect(proberFailureOf('diving-fish', new ServerImportFailedError('not_found', null))).toBe('invalidCredentials')
    expect(proberFailureOf('diving-fish', new ServerImportFailedError('forbidden', null))).toBe('invalidCredentials')
    expect(proberFailureOf('diving-fish', new ServerImportFailedError('timeout', null))).toBe('unavailable')
    expect(proberFailureOf('diving-fish', new TypeError('Failed to fetch'))).toBe('unavailable')
  })

  it('LXNS: a lost connection pauses; anything else backs off', () => {
    expect(proberFailureOf('lxns', new ServerImportFailedError('connection_expired', null))).toBe('invalidCredentials')
    expect(proberFailureOf('lxns', new ServerImportFailedError('not_connected', null))).toBe('invalidCredentials')
    expect(proberFailureOf('lxns', new Error('LXNS token expired, reconnect'))).toBe('invalidCredentials')
    expect(proberFailureOf('lxns', new ServerImportFailedError('upstream_error', null))).toBe('unavailable')
    // The DXRating session ended: the default message "Unauthorized" contains "authorize"
    expect(proberFailureOf('lxns', new ORPCError('UNAUTHORIZED'))).toBe('unavailable')
  })

  it('maishift: invalid handle, private/missing profile, or expired OAuth pause; rate limit or 5xx back off', () => {
    expect(proberFailureOf('maishift', new ServerImportFailedError('connection_expired', null))).toBe(
      'invalidCredentials',
    )
    expect(proberFailureOf('maishift', new ServerImportFailedError('not_public', null))).toBe('invalidCredentials')
    expect(proberFailureOf('maishift', new ServerImportFailedError('not_found', null))).toBe('invalidCredentials')
    expect(proberFailureOf('maishift', new ServerImportFailedError('rate_limited', null))).toBe('unavailable')
    expect(proberFailureOf('maishift', new ServerImportFailedError('upstream_error', null))).toBe('unavailable')
  })

  it('another import of the same source running says nothing about the source', () => {
    expect(proberFailureOf('lxns', new ImportAlreadyRunningError(null))).toBeNull()
    expect(proberFailureOf('diving-fish', new ImportAlreadyRunningError(null))).toBeNull()
    expect(proberFailureOf('maishift', new ImportAlreadyRunningError(null))).toBeNull()
    expect(proberFailureOf('kamaitachi', new ImportAlreadyRunningError(null))).toBeNull()
  })

  it('distinguishes Diving-Fish OAuth and Kamaitachi OAuth/public accounts and classifies failures', () => {
    expect(divingFishAccount({ mode: 'oauth' }, null)).toBeNull()
    expect(divingFishAccount({ mode: 'oauth' }, 'user-1')).not.toBeNull()
    expect(divingFishAccount({ mode: 'oauth' }, 'user-1')).not.toBe(divingFishAccount({ username: 'alice' }))

    expect(kamaitachiAccount(null, { mode: 'oauth' })).toBeNull()
    expect(kamaitachiAccount('user-1', { mode: 'oauth' })).not.toBe(
      kamaitachiAccount('user-1', { mode: 'public', user: 'alice' }),
    )
    expect(kamaitachiAccount(null, { mode: 'public', user: ' alice ' })).toBe(
      kamaitachiAccount(null, { mode: 'public', user: 'alice' }),
    )

    expect(proberFailureOf('diving-fish', new ServerImportFailedError('connection_expired', null))).toBe(
      'invalidCredentials',
    )
    expect(proberFailureOf('kamaitachi', new ServerImportFailedError('connection_expired', null))).toBe(
      'invalidCredentials',
    )
    expect(proberFailureOf('kamaitachi', new ServerImportFailedError('not_public', null))).toBe('invalidCredentials')
    expect(proberFailureOf('kamaitachi', new ServerImportFailedError('not_found', null))).toBe('invalidCredentials')
    expect(proberFailureOf('kamaitachi', new ServerImportFailedError('rate_limited', null))).toBe('unavailable')
  })
})

it('keys a cloud save refresh by source, save, 6-hour window and attempt', () => {
  const key = autoProberImportKey('diving-fish', 'save-1', 0, T0)
  expect(key).toMatch(/^[A-Za-z0-9][\w.:-]{7,127}$/)
  expect(autoProberImportKey('diving-fish', 'save-1', 0, T0 + 1)).toBe(key)
  expect(autoProberImportKey('lxns', 'save-1', 0, T0)).not.toBe(key)
  expect(autoProberImportKey('diving-fish', 'save-1', 0, T0 + PROBER_REFRESH_INTERVAL)).not.toBe(key)
  // A retry after a failure in the same window is a new job: the server replays a known key as it is
  expect(autoProberImportKey('diving-fish', 'save-1', 1, T0 + 1)).not.toBe(key)
})