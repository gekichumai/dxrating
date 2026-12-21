import { z } from 'zod'
import type { ScoreRepository } from '@/models/scores/ScoreRepository'
import { persisted } from '@/utils/persisted'
import { isStandalone } from '@/utils/persistentStorage'

/**
 * The iOS browsers the Home Screen hint speaks to. Safari gets its own steps (Share, then Add to Home Screen); the
 * others share one generic line, since their Share button sits in different places
 */
export type IosBrowser = 'safari' | 'chrome' | 'firefox' | 'edge'

export interface BrowserEnvironment {
  userAgent: string
  /** `navigator.maxTouchPoints`: iPadOS reports itself as a Mac, and only its touch screen tells them apart */
  maxTouchPoints: number
  /** `location.protocol`: the iOS app's web view serves the bundle from `capacitor:` */
  protocol: string
}

const IOS_DEVICE = /\b(?:iPhone|iPad|iPod)\b/
const MAC = /\bMacintosh\b/
/** Browsers on iOS that name themselves in the user agent; all of them can add a page to the Home Screen */
const NAMED_IOS_BROWSERS: ReadonlyArray<readonly [RegExp, IosBrowser]> = [
  [/\bCriOS\//, 'chrome'],
  [/\bFxiOS\//, 'firefox'],
  [/\bEdgiOS\//, 'edge'],
]
/** In-app browsers (LINE, X, Facebook, Instagram, WeChat, QQ, Weibo) have no Add to Home Screen */
const IN_APP_BROWSER = /\b(?:Line\/|FBAN|FBAV|Instagram|MicroMessenger|QQ\/|Weibo|Twitter)/i

/**
 * The iOS or iPadOS browser this page runs in, or `null` anywhere else: other systems, the iOS app's web view and
 * in-app browsers. Safari is the one whose user agent carries both `Version/` and `Safari/`; a bare web view has neither.
 */
export const iosBrowserOf = ({ userAgent, maxTouchPoints, protocol }: BrowserEnvironment): IosBrowser | null => {
  if (protocol !== 'https:' && protocol !== 'http:') return null
  const ios = IOS_DEVICE.test(userAgent) || (MAC.test(userAgent) && maxTouchPoints > 1)
  if (!ios || IN_APP_BROWSER.test(userAgent)) return null
  for (const [pattern, browser] of NAMED_IOS_BROWSERS) {
    if (pattern.test(userAgent)) return browser
  }
  if (/\bVersion\/[\d.]+.*\bSafari\//.test(userAgent)) return 'safari'
  return null
}

/** Shown once: the hint was put on screen; dismissed: the visitor closed it */
export const homeScreenHintState = persisted('home-screen-hint', z.enum(['shown', 'dismissed']), null)

/**
 * Whether to show the Home Screen hint: in an iOS browser (which refuses `storage.persist()`, so Safari's 7-day limit
 * can clear the scores), not already opened from the Home Screen, and never shown on this browser before.
 */
export const homeScreenHintBrowser = (input: {
  environment: BrowserEnvironment
  standalone: boolean
  state: 'shown' | 'dismissed' | null
}): IosBrowser | null => {
  if (input.standalone || input.state !== null) return null
  return iosBrowserOf(input.environment)
}

/** The current page's answer to {@link homeScreenHintBrowser}. Browser only: call it from an effect */
export const currentHomeScreenHintBrowser = (): IosBrowser | null => {
  if (typeof window === 'undefined') return null
  return homeScreenHintBrowser({
    environment: {
      userAgent: navigator.userAgent,
      maxTouchPoints: navigator.maxTouchPoints ?? 0,
      protocol: window.location.protocol,
    },
    standalone: isStandalone(),
    state: homeScreenHintState.get(),
  })
}

let offers = 0
const listeners = new Set<() => void>()

/**
 * A successful import asks for the hint, naming the kind of the save it wrote to. Only an import into a local save
 * counts: a cloud save keeps the scores on the server, so its import passes and leaves a later local import on the same
 * page its chance, whichever save is active when it finishes.
 */
export const offerHomeScreenHint = (destination: ScoreRepository['kind']) => {
  if (destination !== 'local') return
  offers += 1
  for (const listener of listeners) listener()
}

/** How many imports into a local save have offered the hint on this page; each new one is a fresh chance to show it */
export const homeScreenHintOfferCount = () => offers

export const subscribeToHomeScreenHintOffer = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Forgets this page's offers, for tests */
export const resetHomeScreenHintOfferForTests = () => {
  offers = 0
}