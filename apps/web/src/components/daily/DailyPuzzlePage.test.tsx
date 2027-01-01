import type { DailyPuzzleToday } from '@gekichumai/api-contract'
import { toV2Community } from '@gekichumai/dxdata/v2'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { CatalogSliceProvider } from '@/catalog/CatalogContext'
import { resetCommunityListsForTests } from '@/catalog/communityOverlay'
import { attachAnalyticsClient, discardAnalyticsQueue, resetAnalyticsForTests } from '@/lib/analytics'
import { DailyPuzzlePage, dailyPuzzleTodayQuery } from './DailyPuzzlePage'
import { DAILY_PUZZLE_STORAGE_KEY } from './dailyPuzzleState'
import { resetDailyPuzzleViewsForTests } from './dailyPuzzleView'

const fetchToday = vi.fn<() => Promise<Response>>()

const capture = vi.fn()
const viewedEvents = () =>
  capture.mock.calls.filter(([event]) => event === 'daily_puzzle_viewed').map(([, properties]) => properties)

const puzzle = (number: number) => ({ number, maxGuesses: 8 }) as DailyPuzzleToday

/**
 * The app's router over the browser's own history, so the page reads its `?from=` off the address as it does live,
 * with /daily and one page a hint chip links to. Omit `today` to exercise a cold load.
 */
const renderApp = (path: string, today?: DailyPuzzleToday) => {
  window.history.replaceState(null, '', path)
  const rootRoute = createRootRoute({ component: Outlet })
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: '/daily', component: DailyPuzzlePage }),
    createRoute({ getParentRoute: () => rootRoute, path: '/versions', component: () => <h1>Versions</h1> }),
  ])
  const router = createRouter({ routeTree, history: createBrowserHistory() })
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
  if (today) queryClient.setQueryData(dailyPuzzleTodayQuery.queryKey, today)
  render(
    <QueryClientProvider client={queryClient}>
      <CatalogSliceProvider slice={null}>
        <RouterProvider router={router} />
      </CatalogSliceProvider>
    </QueryClientProvider>,
  )
  return { router, queryClient }
}

/** The page has mounted and dropped `from` from the address */
const settled = async () => {
  await screen.findByText(/Puzzle #/)
  await waitFor(() => expect(window.location.search).not.toContain('from='))
}

describe('DailyPuzzlePage loading and views', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_BACKEND_URL', 'https://api.example.test')
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input)
      if (new URL(url, window.location.href).pathname === '/api/v1/daily-puzzle/today') return fetchToday()
      // The song search also loads the community overlay.
      return Response.json(toV2Community({ tagGroups: [], tags: [], tagSongs: [] }, []))
    })
    window.localStorage.clear()
    window.sessionStorage.clear()
    resetDailyPuzzleViewsForTests()
    resetAnalyticsForTests()
    fetchToday.mockReset()
    capture.mockReset()
    attachAnalyticsClient({ capture, get_property: vi.fn(), identify: vi.fn(), register: vi.fn(), reset: vi.fn() })
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    resetCommunityListsForTests()
  })

  it('fetches and displays the puzzle even when analytics is blocked', async () => {
    resetAnalyticsForTests()
    discardAnalyticsQueue()
    let resolveToday!: (response: Response) => void
    const pending = new Promise<Response>((resolve) => {
      resolveToday = resolve
    })
    fetchToday.mockReturnValueOnce(pending)

    renderApp('/daily')
    await screen.findByRole('progressbar', { name: 'Loading the puzzle…' })
    await waitFor(() => expect(fetchToday).toHaveBeenCalledOnce())
    resolveToday(Response.json(puzzle(12)))
    await screen.findByText(/Puzzle #12/)
  })

  it('shows a request error without reporting a view when the puzzle fails to load', async () => {
    fetchToday.mockRejectedValueOnce(new Error('Network unavailable'))
    renderApp('/daily')
    await screen.findByText('Something went wrong. Try again.')
    expect(viewedEvents()).toEqual([])
  })

  it('links to the chart puzzle while the song puzzle is being played', async () => {
    vi.stubEnv('VITE_CHART_PUZZLE_ENABLED', 'true')
    renderApp('/daily', puzzle(12))
    const link = await screen.findByRole('link', { name: /Daily chart puzzle/ })
    expect(link.getAttribute('href')).toBe('/daily/chart?from=daily')
  })

  it('shows no chart puzzle link while the chart puzzle is off', async () => {
    vi.stubEnv('VITE_CHART_PUZZLE_ENABLED', 'false')
    renderApp('/daily', puzzle(12))
    await screen.findByText(/Puzzle #12/)
    expect(screen.queryByRole('link', { name: /Daily chart puzzle/ })).toBeNull()
  })

  it('reports the first view once, with the entry it came through', async () => {
    renderApp('/daily?from=home', puzzle(12))
    await settled()
    expect(viewedEvents()).toEqual([{ puzzle_number: 12, status: 'new', entry: 'home' }])
  })

  it('reports nothing when Back from a hint link mounts the page again in the same tab', async () => {
    const { router } = renderApp('/daily?from=home', puzzle(12))
    await settled()

    // A hint chip navigates inside the app (InternalLink), then the player goes Back to an address without `from`
    await act(() => router.navigate({ to: '/versions' }))
    await screen.findByRole('heading', { name: 'Versions' })
    act(() => router.history.back())
    await screen.findByText(/Puzzle #/)
    expect(window.location.search).toBe('')

    expect(viewedEvents()).toEqual([{ puzzle_number: 12, status: 'new', entry: 'home' }])
  })

  it('reports the next puzzle again in the same tab', async () => {
    const { router, queryClient } = renderApp('/daily?from=home', puzzle(12))
    await settled()
    await act(() => router.navigate({ to: '/versions' }))
    // The next day's puzzle, opened from /rating
    queryClient.setQueryData(dailyPuzzleTodayQuery.queryKey, puzzle(13))
    await act(() => router.navigate({ href: '/daily?from=rating' }))
    await settled()

    expect(viewedEvents()).toEqual([
      { puzzle_number: 12, status: 'new', entry: 'home' },
      { puzzle_number: 13, status: 'new', entry: 'rating' },
    ])
  })

  it('still reports once per puzzle where sessionStorage throws', async () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    })
    const { router } = renderApp('/daily?from=home', puzzle(12))
    await settled()
    await act(() => router.navigate({ to: '/versions' }))
    await screen.findByRole('heading', { name: 'Versions' })
    act(() => router.history.back())
    await screen.findByText(/Puzzle #/)

    expect(viewedEvents()).toEqual([{ puzzle_number: 12, status: 'new', entry: 'home' }])
  })
})

describe('DailyPuzzlePage sharing a result', () => {
  const solvedGuess = {
    songId: 'dsng_secret',
    solved: true,
    genre: { value: 'maimai', verdict: 'match' },
    version: { value: 'FESTiVAL', verdict: 'match', direction: null },
    bpm: { value: 180, verdict: 'match', direction: null },
    level: { value: '13+', internalLevel: 13.7, verdict: 'match', direction: null },
    artist: { value: 'Secret Artist', verdict: 'match' },
  }

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(toV2Community({ tagGroups: [], tags: [], tagSongs: [] }, []))),
    )
    window.localStorage.clear()
    window.sessionStorage.clear()
    window.localStorage.setItem(
      DAILY_PUZZLE_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        games: { 12: { guesses: [solvedGuess], answerSongId: 'dsng_secret' } },
        streak: { current: 1, best: 1, lastSolved: 12 },
      }),
    )
    resetDailyPuzzleViewsForTests()
    resetAnalyticsForTests()
    capture.mockReset()
    attachAnalyticsClient({ capture, get_property: vi.fn(), identify: vi.fn(), register: vi.fn(), reset: vi.fn() })
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    resetCommunityListsForTests()
  })

  const today = { number: 12, maxGuesses: 8, nextPuzzleAt: '2026-12-07T00:00:00.000Z' } as DailyPuzzleToday

  it('links to the chart puzzle below the result', async () => {
    vi.stubEnv('VITE_CHART_PUZZLE_ENABLED', 'true')
    renderApp('/daily', today)
    const link = await screen.findByRole('link', { name: /Daily chart puzzle/ })
    expect(link.getAttribute('href')).toBe('/daily/chart?from=daily')
    const result = screen.getByRole('heading', { name: 'Solved in 1/8' })
    expect(result.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('links to X’s composer with the spoiler-free result, the hashtag and the X-tagged link', async () => {
    renderApp('/daily', today)
    const post = await screen.findByRole('link', { name: 'Post to X' })
    const href = new URL(post.getAttribute('href')!)
    expect(href.origin + href.pathname).toBe('https://x.com/intent/post')
    const text = href.searchParams.get('text')!
    expect(text.split('\n')).toEqual([
      expect.stringMatching(/#12 1\/8$/),
      '🟩🟩🟩🟩🟩',
      '#DXRatingDaily',
      'https://dxrating.net/daily?utm_source=x&utm_medium=share&utm_campaign=daily',
    ])
    for (const spoiler of ['dsng_', 'Secret Artist', 'FESTiVAL']) expect(text).not.toContain(spoiler)
    expect(post.getAttribute('target')).toBe('_blank')
    expect(post.getAttribute('rel')).toContain('noopener')

    fireEvent.click(post)
    expect(capture).toHaveBeenCalledWith(
      'daily_puzzle_shared',
      expect.objectContaining({ puzzle_number: 12, outcome: 'opened', target: 'x' }),
    )
  })

  it('copies the result with the share-tagged link where there is no share sheet', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...window.navigator, share: undefined, clipboard: { writeText } })
    renderApp('/daily', today)
    fireEvent.click(await screen.findByRole('button', { name: 'Share result' }))

    await waitFor(() =>
      expect(capture).toHaveBeenCalledWith(
        'daily_puzzle_shared',
        expect.objectContaining({ puzzle_number: 12, outcome: 'copied', target: 'copy' }),
      ),
    )
    expect(writeText).toHaveBeenCalledWith(
      expect.stringMatching(
        /\nhttps:\/\/dxrating\.net\/daily\?utm_source=daily_share&utm_medium=share&utm_campaign=daily$/,
      ),
    )
  })
})