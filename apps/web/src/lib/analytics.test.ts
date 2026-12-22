import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  achievementRateBand,
  attachAnalyticsClient,
  captureAnalyticsEvent,
  createRatingImportTracker,
  detectAnalyticsDeployment,
  detectAnalyticsPlatform,
  discardAnalyticsQueue,
  identifyAnalyticsUser,
  registerAnalyticsContext,
  registerBaseAnalyticsContext,
  resetAnalyticsForTests,
  resetAnalyticsUser,
  sanitizeAnalyticsEvent,
  sanitizeAnalyticsUrl,
  watchFirstEngagement,
} from './analytics'
import { resetPersistentStorageRequestForTests } from '@/utils/persistentStorage'

/** The browser's StorageManager, with `persist()` answering `granted` */
const stubStorageManager = (granted: boolean | undefined) => {
  const persist = vi.fn(async () => granted ?? false)
  vi.stubGlobal('navigator', {
    ...globalThis.navigator,
    storage: granted === undefined ? undefined : { persist, persisted: async () => false },
  })
  return persist
}

const fakePostHog = () => ({
  capture: vi.fn(),
  get_property: vi.fn(),
  identify: vi.fn(),
  register: vi.fn(),
  reset: vi.fn(),
})

const posthog = fakePostHog()

describe('analytics', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetAnalyticsForTests()
    attachAnalyticsClient(posthog)
  })

  it('captures typed events with their properties', () => {
    captureAnalyticsEvent('tab_switched', { tab: 'rating', source: 'top_navigation' })

    expect(posthog.capture).toHaveBeenCalledWith('tab_switched', {
      tab: 'rating',
      source: 'top_navigation',
    })
  })

  it('does not identify or reset an unchanged anonymous identity', () => {
    posthog.get_property.mockReturnValue(undefined)

    resetAnalyticsUser()
    expect(posthog.reset).not.toHaveBeenCalled()

    identifyAnalyticsUser('user-1')
    expect(posthog.identify).toHaveBeenCalledWith('user-1')
  })

  it('does not identify an already identified user again', () => {
    posthog.get_property.mockReturnValue('user-1')

    identifyAnalyticsUser('user-1')

    expect(posthog.identify).not.toHaveBeenCalled()
  })

  it('resets before identifying a different signed-in user', () => {
    posthog.get_property.mockReturnValue('user-1')

    identifyAnalyticsUser('user-2')

    expect(posthog.reset).toHaveBeenCalledOnce()
    expect(posthog.identify).toHaveBeenCalledWith('user-2')
  })

  it('removes query parameters and fragments from analytics URLs', () => {
    expect(sanitizeAnalyticsUrl('https://dxrating.net/search?q=private#result')).toBe('https://dxrating.net/search')
    expect(sanitizeAnalyticsUrl('/search?q=private#result')).toBe('/search')
  })

  it('sanitizes URL properties without dropping required event properties', () => {
    const event = sanitizeAnalyticsEvent({
      uuid: 'event-1',
      event: '$pageview',
      properties: {
        token: 'project-token',
        $current_url: 'https://dxrating.net/search?q=private',
        $referrer: 'https://example.com/source?campaign=private',
      },
    })

    expect(event?.properties).toMatchObject({
      token: 'project-token',
      $current_url: 'https://dxrating.net/search',
      $referrer: 'https://example.com/source',
    })
  })

  it('buckets achievement rates without exposing exact scores', () => {
    expect(achievementRateBand(100.6)).toBe('100.5-101')
    expect(achievementRateBand(99.75)).toBe('99-99.9999')
    expect(achievementRateBand(79.9)).toBe('below-80')
  })

  it('detects the iOS shell from its URL scheme or native bridge', () => {
    expect(detectAnalyticsPlatform('https://dxrating.net/search')).toBe('web')
    expect(detectAnalyticsPlatform('capacitor://localhost/rating')).toBe('ios')
    expect(detectAnalyticsPlatform('https://dxrating.net/', 'ios')).toBe('ios')
    expect(detectAnalyticsPlatform('https://dxrating.net/', 'web')).toBe('web')
    expect(detectAnalyticsPlatform('not a url')).toBe('web')
  })

  it('classifies deployments without treating the iOS shell as localhost', () => {
    expect(detectAnalyticsDeployment('https://dxrating.net/', 'web')).toBe('production')
    expect(detectAnalyticsDeployment('http://localhost:5173/', 'web')).toBe('development')
    expect(detectAnalyticsDeployment('http://127.0.0.1:5173/', 'web')).toBe('development')
    expect(detectAnalyticsDeployment('https://dxrating-preview.galvin.workers.dev/', 'web')).toBe('preview')
    expect(detectAnalyticsDeployment('capacitor://localhost/', 'ios')).toBe('production')
  })

  it('registers platform, deployment, region and version as super properties', () => {
    registerBaseAnalyticsContext(posthog, {
      platform: 'web',
      deployment: 'production',
      game_version: 'circle-plus',
      region: 'intl',
    })

    expect(posthog.register).toHaveBeenCalledWith({
      platform: 'web',
      deployment: 'production',
      game_version: 'circle-plus',
      region: 'intl',
    })
  })

  it('reports each rating import outcome once', () => {
    const tracker = createRatingImportTracker('local', 'lxns', 'merge', 'automatic')
    tracker.succeeded(42, 1, 'cn')
    tracker.failed('late_failure')

    expect(posthog.capture).toHaveBeenNthCalledWith(1, 'rating_import_started', {
      source: 'lxns',
      mode: 'merge',
      trigger: 'automatic',
    })
    expect(posthog.capture).toHaveBeenNthCalledWith(
      2,
      'rating_import_succeeded',
      expect.objectContaining({ source: 'lxns', entry_count: 42, warning_count: 1, region: 'cn' }),
    )
    // The save the import wrote to steers the Home Screen hint only; it is not an event property
    expect(posthog.capture.mock.calls[1][1]).not.toHaveProperty('destination')
    expect(posthog.capture).toHaveBeenCalledTimes(2)
  })

  describe('keeping the storage', () => {
    beforeEach(() => {
      window.localStorage.clear()
      resetPersistentStorageRequestForTests()
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('asks after the first successful import, once per page, and reports the answer', async () => {
      const persist = stubStorageManager(true)

      createRatingImportTracker('local', 'json').failed('bad_file')
      expect(persist).not.toHaveBeenCalled()

      createRatingImportTracker('local', 'json').succeeded(3)
      await vi.waitFor(() =>
        expect(posthog.capture).toHaveBeenCalledWith(
          'storage_persist_requested',
          expect.objectContaining({ granted: true, trigger: 'import' }),
        ),
      )

      createRatingImportTracker('local', 'json').succeeded(4)
      await vi.waitFor(() => expect(posthog.capture).toHaveBeenCalledTimes(7))
      expect(persist).toHaveBeenCalledOnce()
    })

    it('reports nothing more where the browser has no storage manager', async () => {
      stubStorageManager(undefined)

      createRatingImportTracker('local', 'json').succeeded(3)
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(posthog.capture).not.toHaveBeenCalledWith('storage_persist_requested', expect.anything())
    })
  })

  it('restores platform and deployment after an identity reset', () => {
    registerBaseAnalyticsContext(posthog, {
      platform: 'web',
      deployment: 'production',
      game_version: 'magical',
      region: 'jp',
    })
    vi.clearAllMocks()

    posthog.get_property.mockReturnValue('user-1')
    identifyAnalyticsUser('user-2')
    expect(posthog.reset.mock.invocationCallOrder[0]).toBeLessThan(posthog.register.mock.invocationCallOrder[0])
    expect(posthog.register).toHaveBeenCalledWith({ platform: 'web', deployment: 'production' })
    expect(posthog.register.mock.invocationCallOrder[0]).toBeLessThan(posthog.identify.mock.invocationCallOrder[0])

    vi.clearAllMocks()
    posthog.get_property.mockReturnValue('user-2')
    resetAnalyticsUser()
    expect(posthog.reset).toHaveBeenCalledOnce()
    expect(posthog.register).toHaveBeenCalledWith({ platform: 'web', deployment: 'production' })
  })
})

describe('analytics before PostHog loads', () => {
  beforeEach(() => {
    resetAnalyticsForTests()
  })

  it('keeps calls made before PostHog loads and runs them in order once it does', () => {
    captureAnalyticsEvent('song_hub_viewed', { song_id: 'song', has_records: false })
    identifyAnalyticsUser('user-1')
    registerAnalyticsContext({
      app_surface: 'web',
      game_version: 'circle-plus',
      region: 'jp',
      language: 'ja',
      calculated_rating: 0,
      rating_entry_count: 0,
    })

    const client = fakePostHog()
    attachAnalyticsClient(client)

    expect(client.capture).toHaveBeenCalledWith('song_hub_viewed', { song_id: 'song', has_records: false })
    expect(client.identify).toHaveBeenCalledWith('user-1')
    expect(client.register).toHaveBeenCalledWith(expect.objectContaining({ region: 'jp', language: 'ja' }))
    expect(client.capture.mock.invocationCallOrder[0]).toBeLessThan(client.identify.mock.invocationCallOrder[0])
    expect(client.identify.mock.invocationCallOrder[0]).toBeLessThan(client.register.mock.invocationCallOrder[0])
  })

  it('reads the identity when the call runs, not when it was made', () => {
    identifyAnalyticsUser('user-1')

    const client = fakePostHog()
    client.get_property.mockReturnValue('user-1')
    attachAnalyticsClient(client)

    expect(client.identify).not.toHaveBeenCalled()
    expect(client.reset).not.toHaveBeenCalled()
  })

  it('keeps a failing queued call from stopping the rest', () => {
    captureAnalyticsEvent('about_dialog_opened', {})
    captureAnalyticsEvent('tab_switched', { tab: 'rating', source: 'top_navigation' })

    const client = fakePostHog()
    client.capture.mockImplementationOnce(() => {
      throw new Error('SDK error')
    })
    attachAnalyticsClient(client)

    expect(client.capture).toHaveBeenLastCalledWith('tab_switched', { tab: 'rating', source: 'top_navigation' })
  })

  it('drops queued calls when PostHog cannot load', () => {
    captureAnalyticsEvent('about_dialog_opened', {})
    discardAnalyticsQueue()
    captureAnalyticsEvent('about_dialog_opened', {})

    const client = fakePostHog()
    attachAnalyticsClient(client)

    expect(client.capture).not.toHaveBeenCalled()
  })
})
describe('engaged', () => {
  const engagedCalls = (client: ReturnType<typeof fakePostHog>) =>
    client.capture.mock.calls.filter(([event]) => event === 'engaged')

  beforeEach(() => {
    resetAnalyticsForTests()
  })

  it('fires once per page load, on the first real input', () => {
    const page = new EventTarget()
    const client = fakePostHog()
    attachAnalyticsClient(client)
    watchFirstEngagement(page)

    page.dispatchEvent(new Event('pointerdown'))
    page.dispatchEvent(new Event('keydown'))
    page.dispatchEvent(new Event('wheel'))
    page.dispatchEvent(new Event('touchstart'))

    expect(engagedCalls(client)).toEqual([['engaged', { trigger: 'pointerdown', ms_since_load: expect.any(Number) }]])
  })

  it.each(['keydown', 'wheel', 'touchstart'] as const)('counts %s as the first input', (trigger) => {
    const page = new EventTarget()
    const client = fakePostHog()
    attachAnalyticsClient(client)
    watchFirstEngagement(page)

    page.dispatchEvent(new Event(trigger))

    expect(engagedCalls(client)).toEqual([['engaged', { trigger, ms_since_load: expect.any(Number) }]])
  })

  it('never fires on load alone, nor on a scroll the page made itself', () => {
    const page = new EventTarget()
    const client = fakePostHog()
    watchFirstEngagement(page)

    // Scroll restoration and anchor jumps fire `scroll` with nobody there
    page.dispatchEvent(new Event('scroll'))
    page.dispatchEvent(new Event('load'))
    attachAnalyticsClient(client)
    client.capture('$pageview')

    expect(engagedCalls(client)).toEqual([])
  })

  it('listens once even when it is asked to watch again', () => {
    const page = new EventTarget()
    const client = fakePostHog()
    attachAnalyticsClient(client)
    watchFirstEngagement(page)
    watchFirstEngagement(page)

    page.dispatchEvent(new Event('keydown'))

    expect(engagedCalls(client)).toHaveLength(1)
  })

  it('keeps an input made before PostHog loads and sends it once it does', () => {
    const page = new EventTarget()
    watchFirstEngagement(page)

    page.dispatchEvent(new Event('touchstart'))
    const client = fakePostHog()
    attachAnalyticsClient(client)

    expect(engagedCalls(client)).toEqual([['engaged', { trigger: 'touchstart', ms_since_load: expect.any(Number) }]])
  })
})