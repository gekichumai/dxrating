import { beforeEach, describe, expect, it } from 'vite-plus/test'
import {
  type BrowserEnvironment,
  homeScreenHintBrowser,
  homeScreenHintState,
  iosBrowserOf,
  homeScreenHintOfferCount,
  offerHomeScreenHint,
  resetHomeScreenHintOfferForTests,
  subscribeToHomeScreenHintOffer,
} from '@/utils/homeScreenHint'

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iphoneFirefox:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
  iphoneEdge:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.2903.68 Mobile/15E148 Safari/605.1.15',
  ipadOrMacSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  iphoneLine:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0',
  iphoneWebView:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
}

const env = (userAgent: string, overrides: Partial<BrowserEnvironment> = {}): BrowserEnvironment => ({
  userAgent,
  maxTouchPoints: 5,
  protocol: 'https:',
  ...overrides,
})

describe('iosBrowserOf', () => {
  it('names Safari, Chrome, Firefox and Edge on an iPhone', () => {
    expect(iosBrowserOf(env(UA.iphoneSafari))).toBe('safari')
    expect(iosBrowserOf(env(UA.iphoneChrome))).toBe('chrome')
    expect(iosBrowserOf(env(UA.iphoneFirefox))).toBe('firefox')
    expect(iosBrowserOf(env(UA.iphoneEdge))).toBe('edge')
  })

  it('takes a touch screen behind a Mac user agent for an iPad, and a Mac without one for a Mac', () => {
    expect(iosBrowserOf(env(UA.ipadOrMacSafari, { maxTouchPoints: 5 }))).toBe('safari')
    expect(iosBrowserOf(env(UA.ipadOrMacSafari, { maxTouchPoints: 0 }))).toBeNull()
  })

  it('leaves out Android, in-app browsers and the iOS app web view', () => {
    expect(iosBrowserOf(env(UA.androidChrome))).toBeNull()
    expect(iosBrowserOf(env(UA.iphoneLine))).toBeNull()
    expect(iosBrowserOf(env(UA.iphoneWebView))).toBeNull()
    expect(iosBrowserOf(env(UA.iphoneSafari, { protocol: 'capacitor:' }))).toBeNull()
  })
})

describe('homeScreenHintBrowser', () => {
  it('offers the hint in an iOS browser tab that has never shown it', () => {
    expect(homeScreenHintBrowser({ environment: env(UA.iphoneSafari), standalone: false, state: null })).toBe('safari')
    expect(homeScreenHintBrowser({ environment: env(UA.iphoneChrome), standalone: false, state: null })).toBe('chrome')
  })

  it('stays quiet when the site already runs from the Home Screen', () => {
    expect(homeScreenHintBrowser({ environment: env(UA.iphoneSafari), standalone: true, state: null })).toBeNull()
  })

  it('stays quiet once it was shown or dismissed', () => {
    expect(homeScreenHintBrowser({ environment: env(UA.iphoneSafari), standalone: false, state: 'shown' })).toBeNull()
    expect(
      homeScreenHintBrowser({ environment: env(UA.iphoneSafari), standalone: false, state: 'dismissed' }),
    ).toBeNull()
  })

  it('stays quiet outside iOS', () => {
    expect(homeScreenHintBrowser({ environment: env(UA.androidChrome), standalone: false, state: null })).toBeNull()
  })
})

describe('the offer and the stored state', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetHomeScreenHintOfferForTests()
  })

  it('tells subscribers about every offer from an import into a local save, and ignores cloud saves', () => {
    let calls = 0
    const unsubscribe = subscribeToHomeScreenHintOffer(() => {
      calls += 1
    })
    expect(homeScreenHintOfferCount()).toBe(0)
    offerHomeScreenHint('cloud')
    expect(homeScreenHintOfferCount()).toBe(0)
    offerHomeScreenHint('local')
    offerHomeScreenHint('local')
    unsubscribe()
    offerHomeScreenHint('local')
    expect(homeScreenHintOfferCount()).toBe(3)
    expect(calls).toBe(2)
  })

  it('reads back only the states it knows', () => {
    expect(homeScreenHintState.get()).toBeNull()
    homeScreenHintState.set('dismissed')
    expect(homeScreenHintState.get()).toBe('dismissed')
    window.localStorage.setItem('home-screen-hint', '"later"')
    expect(homeScreenHintState.get()).toBeNull()
  })
})