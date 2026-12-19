import type { PostHog } from 'posthog-js'
import { useState, useSyncExternalStore } from 'react'
import { z } from 'zod'
import { persisted } from '@/utils/persisted'
import { detectAnalyticsDeployment } from './analytics'

/**
 * PostHog feature flags for web experiments. PostHog loads after hydration (src/setup/init-client.ts), so a flag is
 * `undefined` until its flags arrive, and `false` for good when PostHog cannot load (blocked or offline). Preview and
 * local deployments turn every experiment on, so PRs can be tried and screenshotted before a flag exists.
 */

/** The daily song puzzle (gekichumai/meta#99). Created in PostHog by the owner when the experiment starts. */
export const DAILY_PUZZLE_FLAG = 'daily-song-puzzle'

/**
 * Flags whose last loaded value this browser keeps, for UI that decides at mount (`useFeatureFlagAtMount`). The value
 * is written each time PostHog's flags load, so a change to the flag reaches the next page load.
 */
const REMEMBERED_FLAGS: readonly string[] = [DAILY_PUZZLE_FLAG]

const rememberedFlags = persisted<Record<string, boolean>, Record<string, boolean>>(
  'dxrating-feature-flags',
  z.record(z.string(), z.boolean()),
  {},
)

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
    const remembered: Record<string, boolean> = {}
    for (const name of REMEMBERED_FLAGS) {
      try {
        remembered[name] = loadedClient.isFeatureEnabled(name) === true
      } catch {
        remembered[name] = false
      }
    }
    // Where storage refuses it, the next page load decides from the live flag alone
    rememberedFlags.set(remembered)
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

/** A flag's state for UI that decides once: the live flag once loaded, else the value last loaded here, else off */
export const readFeatureFlagAtMount = (name: string, href = window.location.href): boolean =>
  readFeatureFlag(name, href) ?? rememberedFlags.get()[name] ?? false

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

/**
 * A flag's state fixed when the component mounts (`readFeatureFlagAtMount`), for UI that must not appear after the page
 * has painted: content moving under a reader's finger is a mis-tap and layout shift. The flag usually loads after the
 * first paint, so a flag turned on shows from the next page load (or an in-app navigation after the flags load). The
 * flag must be in `REMEMBERED_FLAGS`. Off on the server.
 */
export const useFeatureFlagAtMount = (name: string): boolean =>
  useState(() => typeof window !== 'undefined' && readFeatureFlagAtMount(name))[0]