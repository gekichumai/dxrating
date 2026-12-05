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
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CatalogSliceProvider } from '@/catalog/CatalogContext'
import { resetCommunityListsForTests } from '@/catalog/communityOverlay'
import { attachAnalyticsClient, resetAnalyticsForTests } from '@/lib/analytics'
import { DailyPuzzlePage, dailyPuzzleTodayQuery } from './DailyPuzzlePage'
import { resetDailyPuzzleViewsForTests } from './dailyPuzzleView'

const capture = vi.fn()
const viewedEvents = () =>
  capture.mock.calls.filter(([event]) => event === 'daily_puzzle_viewed').map(([, properties]) => properties)

const puzzle = (number: number) => ({ number, maxGuesses: 8 }) as DailyPuzzleToday

/**
 * The app's router over the browser's own history, so the page reads its `?from=` off the address as it does live,
 * with /daily and one page a hint chip links to. `today` is the puzzle the server answers.
 */
const renderApp = (path: string, today: DailyPuzzleToday) => {
  window.history.replaceState(null, '', path)
  const rootRoute = createRootRoute({ component: Outlet })
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: '/daily', component: DailyPuzzlePage }),
    createRoute({ getParentRoute: () => rootRoute, path: '/versions', component: () => <h1>Versions</h1> }),
  ])
  const router = createRouter({ routeTree, history: createBrowserHistory() })
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
  queryClient.setQueryData(dailyPuzzleTodayQuery.queryKey, today)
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

// Off production every experiment is on (lib/featureFlags.ts), so the flag reads as on here
describe('DailyPuzzlePage daily_puzzle_viewed', () => {
  beforeEach(() => {
    // The community overlay (tags and aliases) the song search reads: none
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(toV2Community({ tagGroups: [], tags: [], tagSongs: [] }, []))),
    )
    window.localStorage.clear()
    window.sessionStorage.clear()
    resetDailyPuzzleViewsForTests()
    resetAnalyticsForTests()
    capture.mockReset()
    attachAnalyticsClient({ capture, get_property: vi.fn(), identify: vi.fn(), register: vi.fn(), reset: vi.fn() })
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    resetCommunityListsForTests()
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