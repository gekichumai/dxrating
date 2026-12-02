import type { PostHog } from 'posthog-js'
import { useSyncExternalStore } from 'react'
import { detectAnalyticsDeployment } from './analytics'

/**
 * PostHog feature flags for web experiments. PostHog loads after hydration (src/setup/init-client.ts), so a flag is
 * `undefined` until its flags arrive, and `false` for good when PostHog cannot load (blocked or offline). Preview and
 * local deployments turn every experiment on, so PRs can be tried and screenshotted before a flag exists.
 */

/** The daily song puzzle (gekichumai/meta#99). Created in PostHog by the owner when the experiment starts. */
export const DAILY_PUZZLE_FLAG = 'daily-song-puzzle'

export type FeatureFlagClient = Pick<PostHog, 'isFeatureEnabled' | 'onFeatureFlags'>

let client: FeatureFlagClient | undefined
let loaded = false
const listeners = new Set<() => void>()

const notify = () => {
  for (const listener of listeners) listener()
}

/** Called once PostHog has loaded: flags resolve when its first flag response arrives */
export const attachFeatureFlagClient = (loadedClient: FeatureFlagClient) => {
  client = loadedClient
  loadedClient.onFeatureFlags(() => {
    loaded = true
    notify()
  })
}

/** PostHog will not load: every flag is off */
export const discardFeatureFlags = () => {
  if (client) return
  loaded = true
  notify()
}

/** Test-only: back to the initial, not-yet-loaded state */
export const resetFeatureFlagsForTests = () => {
  client = undefined
  loaded = false
}

/** A flag's state on the page at `href`: undefined until the flags load */
export const readFeatureFlag = (name: string, href = window.location.href): boolean | undefined => {
  if (detectAnalyticsDeployment(href, 'web') !== 'production') return true
  if (!loaded) return undefined
  try {
    return client?.isFeatureEnabled(name) === true
  } catch {
    return false
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** A flag's state: undefined on the server and until the flags load */
export const useFeatureFlag = (name: string): boolean | undefined =>
  useSyncExternalStore(
    subscribe,
    () => readFeatureFlag(name),
    () => undefined,
  )