import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  attachFeatureFlagClient,
  DAILY_PUZZLE_FLAG,
  discardFeatureFlags,
  readFeatureFlag,
  resetFeatureFlagsForTests,
} from './featureFlags'

const PRODUCTION = 'https://dxrating.net/daily'

const fakeClient = (enabled: boolean) => {
  let onLoaded: (() => void) | undefined
  return {
    isFeatureEnabled: vi.fn(() => enabled),
    onFeatureFlags: vi.fn((callback: () => void) => {
      onLoaded = callback
      return () => {}
    }),
    loadFlags: () => onLoaded?.(),
  }
}

describe('feature flags', () => {
  beforeEach(() => {
    resetFeatureFlagsForTests()
  })

  it('is unknown until PostHog loads its flags, then follows the flag', () => {
    expect(readFeatureFlag(DAILY_PUZZLE_FLAG, PRODUCTION)).toBeUndefined()
    const client = fakeClient(true)
    attachFeatureFlagClient(client as never)
    expect(readFeatureFlag(DAILY_PUZZLE_FLAG, PRODUCTION)).toBeUndefined()
    client.loadFlags()
    expect(readFeatureFlag(DAILY_PUZZLE_FLAG, PRODUCTION)).toBe(true)
    expect(client.isFeatureEnabled).toHaveBeenCalledWith('daily-song-puzzle')
  })

  it('is off when the flag is off or PostHog cannot load', () => {
    const client = fakeClient(false)
    attachFeatureFlagClient(client as never)
    client.loadFlags()
    expect(readFeatureFlag(DAILY_PUZZLE_FLAG, PRODUCTION)).toBe(false)

    resetFeatureFlagsForTests()
    discardFeatureFlags()
    expect(readFeatureFlag(DAILY_PUZZLE_FLAG, PRODUCTION)).toBe(false)
  })

  it('turns experiments on in preview and local deployments', () => {
    expect(readFeatureFlag(DAILY_PUZZLE_FLAG, 'https://pr-123.dxrating.galvin.workers.dev/daily')).toBe(true)
    expect(readFeatureFlag(DAILY_PUZZLE_FLAG, 'http://localhost:5173/daily')).toBe(true)
  })
})