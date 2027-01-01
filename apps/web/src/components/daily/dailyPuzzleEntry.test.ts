import { ORPCError } from '@orpc/client'
import { describe, expect, it } from 'vite-plus/test'
import {
  DAILY_PUZZLE_SHARE_URL,
  DAILY_PUZZLE_X_SHARE_URL,
  dailyGuessErrorKind,
  readDailyPuzzleEntry,
  withoutDailyPuzzleEntry,
} from './dailyPuzzleEntry'

describe('readDailyPuzzleEntry', () => {
  it('reads the link the app opened the puzzle from', () => {
    expect(readDailyPuzzleEntry('?from=home')).toBe('home')
    expect(readDailyPuzzleEntry('?from=rating')).toBe('rating')
    expect(readDailyPuzzleEntry('?from=recap')).toBe('recap')
    expect(readDailyPuzzleEntry('?from=hub')).toBe('hub')
    expect(readDailyPuzzleEntry('?from=daily')).toBe('daily')
  })

  it('tags each shared link with where it was shared', () => {
    expect(Object.fromEntries(new URL(DAILY_PUZZLE_SHARE_URL).searchParams)).toEqual({
      utm_source: 'daily_share',
      utm_medium: 'share',
      utm_campaign: 'daily',
    })
    expect(DAILY_PUZZLE_X_SHARE_URL).toBe('https://dxrating.net/daily?utm_source=x&utm_medium=share&utm_campaign=daily')
  })

  it('reads a shared result’s link as share', () => {
    expect(readDailyPuzzleEntry(new URL(DAILY_PUZZLE_SHARE_URL).search)).toBe('share')
    expect(readDailyPuzzleEntry(new URL(DAILY_PUZZLE_X_SHARE_URL).search)).toBe('share')
    // Links shared before the X button, still in old posts
    expect(readDailyPuzzleEntry('?utm_source=daily&utm_medium=share')).toBe('share')
    expect(readDailyPuzzleEntry('?utm_source=x&utm_medium=share')).toBe('share')
    expect(readDailyPuzzleEntry('?utm_source=elsewhere&utm_medium=share&utm_campaign=daily')).toBe('share')
    // The app's own link wins over a utm a visitor carried along
    expect(readDailyPuzzleEntry('?utm_source=daily&utm_medium=share&from=home')).toBe('home')
  })

  it('reads anything else as direct', () => {
    expect(readDailyPuzzleEntry('')).toBe('direct')
    expect(readDailyPuzzleEntry('?from=elsewhere')).toBe('direct')
    expect(readDailyPuzzleEntry('?utm_source=daily')).toBe('direct')
    expect(readDailyPuzzleEntry('?utm_source=b50&utm_medium=share')).toBe('direct')
    expect(readDailyPuzzleEntry('?utm_source=x')).toBe('direct')
    expect(readDailyPuzzleEntry('?utm_campaign=daily')).toBe('direct')
  })
})

describe('withoutDailyPuzzleEntry', () => {
  it('drops from and keeps every other parameter', () => {
    expect(withoutDailyPuzzleEntry('?from=home')).toBe('')
    expect(withoutDailyPuzzleEntry('?utm_source=daily&from=recap&utm_medium=share')).toBe(
      '?utm_source=daily&utm_medium=share',
    )
  })

  it('leaves an address without from alone', () => {
    expect(withoutDailyPuzzleEntry('')).toBeNull()
    expect(withoutDailyPuzzleEntry('?utm_source=daily&utm_medium=share')).toBeNull()
  })
})

describe('dailyGuessErrorKind', () => {
  it('names a client that did not load', () => {
    expect(dailyGuessErrorKind(new TypeError('Failed to fetch dynamically imported module'), 'load')).toBe('chunk')
  })

  it('tells offline from other requests that got no answer', () => {
    expect(dailyGuessErrorKind(new TypeError('Failed to fetch'), 'request', true)).toBe('network')
    expect(dailyGuessErrorKind(new TypeError('Failed to fetch'), 'request', false)).toBe('offline')
  })

  it('names the server’s answer', () => {
    expect(dailyGuessErrorKind(new ORPCError('NOT_FOUND'), 'request')).toBe('not_open')
    expect(dailyGuessErrorKind(new ORPCError('BAD_REQUEST'), 'request')).toBe('rejected')
    expect(dailyGuessErrorKind(new ORPCError('TOO_MANY_REQUESTS'), 'request')).toBe('rate_limited')
    expect(dailyGuessErrorKind(new ORPCError('SERVICE_UNAVAILABLE'), 'request')).toBe('unavailable')
    expect(dailyGuessErrorKind(new ORPCError('INTERNAL_SERVER_ERROR'), 'request')).toBe('server')
    expect(dailyGuessErrorKind(new ORPCError('MALFORMED_ORPC_RESPONSE'), 'request')).toBe('server')
  })

  it('falls back to unknown', () => {
    expect(dailyGuessErrorKind(new Error('quota'), 'request')).toBe('unknown')
    expect(dailyGuessErrorKind('nope', 'request')).toBe('unknown')
    expect(dailyGuessErrorKind(new ORPCError('SOMETHING_NEW'), 'request')).toBe('unknown')
  })
})