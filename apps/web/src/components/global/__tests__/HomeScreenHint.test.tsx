import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import toast from 'react-hot-toast'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { LocaleProvider } from '@/i18n/LocaleProvider'
import { attachAnalyticsClient, createRatingImportTracker, resetAnalyticsForTests } from '@/lib/analytics'
import { CloudScoreRepository } from '@/models/scores/CloudScoreRepository'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import type { WebScoreRepository } from '@/models/scores/ScoreRepository'
import { FakeCloudSaveServer } from '@/models/scores/__tests__/fakeCloudSaveServer'
import { ScoreRepositoryContext } from '@/models/scores/useScoreRepository'
import { resetHomeScreenHintOfferForTests } from '@/utils/homeScreenHint'
import { IOS_APP_STORE_URL } from '@/utils/iosApp'
import { resetPersistentStorageRequestForTests } from '@/utils/persistentStorage'
import { CustomizedToaster } from '../CustomizedToaster'
import { HomeScreenHint } from '../HomeScreenHint'

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'

const posthog = { capture: vi.fn(), get_property: vi.fn(), identify: vi.fn(), register: vi.fn(), reset: vi.fn() }

const stubBrowser = (userAgent: string, standalone = false) => {
  vi.stubGlobal('navigator', { ...globalThis.navigator, userAgent, maxTouchPoints: 5, standalone, storage: undefined })
}

/** The app's default save: a local one (never persisted, for tests) */
const localSave = new LocalScoreRepository(null)

/** A maimai NET import into `repository` starts; it reports success when its `succeeded` is called */
const startImport = (repository: WebScoreRepository) =>
  createRatingImportTracker(repository.kind, 'maimai_net', 'merge', 'manual')

const importSucceeded = (repository: WebScoreRepository = localSave) => {
  const tracker = startImport(repository)
  act(() => tracker.succeeded(312))
}

const appWith = (repository: WebScoreRepository = localSave) => (
  <ScoreRepositoryContext.Provider value={repository}>
    <LocaleProvider initialLocale="en">
      <CustomizedToaster />
      <HomeScreenHint />
    </LocaleProvider>
  </ScoreRepositoryContext.Provider>
)

const renderApp = (repository?: WebScoreRepository) => render(appWith(repository))

const openedRepos: CloudScoreRepository[] = []

const hintEvents = () =>
  posthog.capture.mock.calls.filter(([event]) => String(event).startsWith('home_screen_hint_')).map(([event]) => event)

describe('HomeScreenHint', () => {
  beforeEach(() => {
    window.localStorage.clear()
    posthog.capture.mockClear()
    resetAnalyticsForTests()
    attachAnalyticsClient(posthog)
    resetHomeScreenHintOfferForTests()
    resetPersistentStorageRequestForTests()
  })

  afterEach(async () => {
    act(() => toast.remove())
    cleanup()
    vi.unstubAllGlobals()
    await Promise.all(openedRepos.splice(0).map((repo) => repo.dispose({ flushTimeoutMs: 0 })))
  })

  it('shows once after an import into a local save in iOS Safari, links the iOS app, and reports shown and dismissed', () => {
    stubBrowser(IPHONE_SAFARI)
    renderApp()
    expect(screen.queryByText('Keep your scores on this device')).toBeNull()

    importSucceeded()
    expect(screen.getByText('Keep your scores on this device')).toBeTruthy()
    expect(screen.getByText(/tap Share, then Add to Home Screen\) and import there/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Or get the iOS app' }).getAttribute('href')).toBe(IOS_APP_STORE_URL)
    expect(hintEvents()).toEqual(['home_screen_hint_shown'])
    expect(posthog.capture).toHaveBeenCalledWith('home_screen_hint_shown', { browser: 'safari' })

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }))
    expect(hintEvents()).toEqual(['home_screen_hint_shown', 'home_screen_hint_dismissed'])
    expect(window.localStorage.getItem('home-screen-hint')).toBe('"dismissed"')

    // A later page load in the same browser imports again and sees nothing
    cleanup()
    act(() => toast.remove())
    resetHomeScreenHintOfferForTests()
    renderApp()
    importSucceeded()
    expect(screen.queryByText('Keep your scores on this device')).toBeNull()
    expect(hintEvents()).toEqual(['home_screen_hint_shown', 'home_screen_hint_dismissed'])
  })

  const openCloudSave = async () => {
    const repository = await CloudScoreRepository.open({
      userId: 'user-1',
      saveId: 'dsav_one',
      api: new FakeCloudSaveServer().api,
      indexedDB: new IDBFactory(),
      locks: null,
      createChannel: null,
      eventTarget: null,
      isVisible: () => true,
    })
    openedRepos.push(repository)
    return repository
  }

  it('stays hidden after an import into a cloud save, whose scores live on the server', async () => {
    stubBrowser(IPHONE_SAFARI)
    const cloudSave = await openCloudSave()
    renderApp(cloudSave)
    importSucceeded(cloudSave)
    expect(screen.queryByText('Keep your scores on this device')).toBeNull()
    expect(hintEvents()).toEqual([])
    expect(window.localStorage.getItem('home-screen-hint')).toBeNull()
  })

  it('goes by the save an import wrote to, not the one active when it finishes', async () => {
    stubBrowser(IPHONE_SAFARI)
    const cloudSave = await openCloudSave()
    const { rerender } = renderApp(cloudSave)

    // A long import into the cloud save starts; the visitor switches to the local save (or signs out) before it ends
    const cloudImport = startImport(cloudSave)
    rerender(appWith(localSave))
    act(() => cloudImport.succeeded(312))
    expect(screen.queryByText('Keep your scores on this device')).toBeNull()
    expect(hintEvents()).toEqual([])
    expect(window.localStorage.getItem('home-screen-hint')).toBeNull()

    // An import into a local save that is still running when the visitor switches to a cloud save does show it
    const localImport = startImport(localSave)
    rerender(appWith(cloudSave))
    act(() => localImport.succeeded(312))
    expect(screen.getByText('Keep your scores on this device')).toBeTruthy()
    expect(hintEvents()).toEqual(['home_screen_hint_shown'])
  })

  it('shows after a local import that follows a cloud import on the same page, and only once', async () => {
    stubBrowser(IPHONE_SAFARI)
    const cloudSave = await openCloudSave()
    const { rerender } = renderApp(cloudSave)
    importSucceeded(cloudSave)
    expect(screen.queryByText('Keep your scores on this device')).toBeNull()
    expect(hintEvents()).toEqual([])

    // The visitor switches to the local save on the same page and imports there
    rerender(appWith())
    expect(screen.queryByText('Keep your scores on this device')).toBeNull()
    importSucceeded()
    expect(screen.getByText('Keep your scores on this device')).toBeTruthy()
    expect(posthog.capture).toHaveBeenCalledWith('home_screen_hint_shown', { browser: 'safari' })
    expect(window.localStorage.getItem('home-screen-hint')).toBe('"shown"')

    // Another local import on the same page shows it no second time
    importSucceeded()
    expect(hintEvents()).toEqual(['home_screen_hint_shown'])
  })

  it('stays hidden when opened from the Home Screen', () => {
    stubBrowser(IPHONE_SAFARI, true)
    renderApp()
    importSucceeded()
    expect(screen.queryByText('Keep your scores on this device')).toBeNull()
    expect(hintEvents()).toEqual([])
  })

  it('stays hidden outside iOS', () => {
    stubBrowser(ANDROID_CHROME)
    renderApp()
    importSucceeded()
    expect(screen.queryByText('Keep your scores on this device')).toBeNull()
    expect(hintEvents()).toEqual([])
  })
})