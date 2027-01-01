import type { ChartPuzzleToday } from '@gekichumai/api-contract'
import { toV2Community } from '@gekichumai/dxdata/v2'
import {
  Experimental_CssVarsProvider as CssVarsProvider,
  experimental_extendTheme as extendTheme,
} from '@mui/material/styles'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { CatalogSliceProvider } from '@/catalog/CatalogContext'
import { resetCommunityListsForTests } from '@/catalog/communityOverlay'
import { attachAnalyticsClient, resetAnalyticsForTests } from '@/lib/analytics'
import { ChartPuzzlePage, chartPuzzleTodayQuery } from './ChartPuzzlePage'
import { CHART_PUZZLE_STORAGE_KEY, resetChartPuzzleViewsForTests } from './chartPuzzleState'

const fetchToday = vi.fn<() => Promise<Response>>()
const fetchCalls: string[] = []
const capture = vi.fn()

const puzzle = (number: number): ChartPuzzleToday => ({
  number,
  date: '2026-12-20',
  nextPuzzleAt: '2026-12-20T16:00:00.000Z',
  maxGuesses: 8,
})

const testTheme = extendTheme()

const renderApp = (path: string, today?: ChartPuzzleToday) => {
  window.history.replaceState(null, '', path)
  const rootRoute = createRootRoute({ component: Outlet })
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: '/daily/chart', component: ChartPuzzlePage }),
  ])
  const router = createRouter({ routeTree, history: createBrowserHistory() })
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
  if (today) queryClient.setQueryData(chartPuzzleTodayQuery.queryKey, today)
  render(
    <CssVarsProvider theme={testTheme} defaultMode="light">
      <QueryClientProvider client={queryClient}>
        <CatalogSliceProvider slice={null}>
          <RouterProvider router={router} />
        </CatalogSliceProvider>
      </QueryClientProvider>
    </CssVarsProvider>,
  )
  return { router, queryClient }
}

describe('ChartPuzzlePage', () => {
  beforeEach(() => {
    fetchCalls.length = 0
    vi.stubEnv('VITE_BACKEND_URL', 'https://api.example.test')
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input)
      fetchCalls.push(url)
      if (new URL(url, window.location.href).pathname === '/api/v1/chart-puzzle/today') return fetchToday()
      return Response.json(toV2Community({ tagGroups: [], tags: [], tagSongs: [] }, []))
    })
    window.localStorage.clear()
    window.sessionStorage.clear()
    resetChartPuzzleViewsForTests()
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

  it('stays disabled by default and issues zero network requests when VITE_CHART_PUZZLE_ENABLED is unset', async () => {
    renderApp('/daily/chart')
    await screen.findByText('The daily chart puzzle is not available yet.')
    expect(fetchToday).not.toHaveBeenCalled()
    expect(fetchCalls).toEqual([])
    expect(screen.queryByRole('img')).toBeNull()
    expect(capture).not.toHaveBeenCalled()
  })

  it('renders credential-free crossOrigin=anonymous excerpt image and reports view when enabled', async () => {
    vi.stubEnv('VITE_CHART_PUZZLE_ENABLED', 'true')
    fetchToday.mockResolvedValueOnce(Response.json(puzzle(12)))

    renderApp('/daily/chart?from=home')
    const img = (await screen.findByRole('img', { name: 'Chart excerpt for puzzle #12' })) as HTMLImageElement
    expect(img.getAttribute('src')).toBe('https://api.example.test/api/v1/chart-puzzle/image/12/core/light')
    expect(img.getAttribute('crossorigin')).toBe('anonymous')
    await waitFor(() =>
      expect(capture).toHaveBeenCalledWith('chart_puzzle_viewed', {
        puzzle_number: 12,
        status: 'new',
        entry: 'home',
      }),
    )
  })

  it('reports entry daily for a view of the from=daily address, then drops from', async () => {
    vi.stubEnv('VITE_CHART_PUZZLE_ENABLED', 'true')
    fetchToday.mockResolvedValueOnce(Response.json(puzzle(12)))

    renderApp('/daily/chart?from=daily')
    await waitFor(() =>
      expect(capture).toHaveBeenCalledWith('chart_puzzle_viewed', {
        puzzle_number: 12,
        status: 'new',
        entry: 'daily',
      }),
    )
    await waitFor(() => expect(window.location.search).toBe(''))
  })

  it('shows stage toggle and unlocked clues, toggles stage, and shares spoiler-free result on completion', async () => {
    vi.stubEnv('VITE_CHART_PUZZLE_ENABLED', 'true')
    const solvedGuess = {
      songId: 'dsng_synth00001',
      solved: true,
      genre: { value: 'maimai', verdict: 'match' },
      version: { value: 'FESTiVAL', verdict: 'match', direction: null },
      bpm: { value: 180, verdict: 'match', direction: null },
      level: { value: '13+', internalLevel: 13.7, verdict: 'match', direction: null },
      artist: { value: 'Synth Artist', verdict: 'match' },
    }
    window.localStorage.setItem(
      CHART_PUZZLE_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        games: {
          12: {
            guesses: [solvedGuess],
            hints: {
              wideAvailable: true,
              sheet: { type: 'dx', level: '13+' },
              song: { genre: 'maimai', bpmBand: '180–199' },
            },
            answer: { songId: 'dsng_synth00001', type: 'dx', difficulty: 'master', level: '13+' },
            usedWide: true,
          },
        },
        streak: { current: 1, best: 1, lastSolved: 12 },
      }),
    )

    renderApp('/daily/chart', puzzle(12))
    const img = (await screen.findByRole('img', { name: 'Chart excerpt for puzzle #12' })) as HTMLImageElement
    expect(img.getAttribute('src')).toBe('https://api.example.test/api/v1/chart-puzzle/image/12/wide/light')

    fireEvent.click(screen.getByRole('button', { name: '2-bar core' }))
    expect(img.getAttribute('src')).toBe('https://api.example.test/api/v1/chart-puzzle/image/12/core/light')
    expect(capture).toHaveBeenCalledWith('chart_puzzle_stage_toggled', { puzzle_number: 12, stage: 'core' })

    const post = screen.getByRole('link', { name: 'Post to X' })
    const href = new URL(post.getAttribute('href')!)
    expect(href.origin + href.pathname).toBe('https://x.com/intent/post')
    const text = href.searchParams.get('text')!
    expect(text.split('\n')).toEqual([
      expect.stringMatching(/#12 1\/8$/),
      '🟩🟩🟩🟩🟩',
      '#DXRatingChart',
      'https://dxrating.net/daily/chart?utm_source=x&utm_medium=share&utm_campaign=chart_puzzle',
    ])
    for (const spoiler of ['dsng_', 'Synth Artist', 'FESTiVAL']) expect(text).not.toContain(spoiler)

    fireEvent.click(post)
    expect(capture).toHaveBeenCalledWith('chart_puzzle_shared', {
      puzzle_number: 12,
      outcome: 'opened',
      target: 'x',
    })
  })

  it('links unlocked sheet/song clue chips and combined clues to filtered chart search', async () => {
    vi.stubEnv('VITE_CHART_PUZZLE_ENABLED', 'true')
    const wrongGuess = {
      songId: 'dsng_synth00001',
      solved: false,
      genre: { value: 'POPS＆アニメ', verdict: 'miss' },
      version: { value: 'ORANGE PLUS', verdict: 'near', direction: 'lower' },
      bpm: { value: 120, verdict: 'miss', direction: 'higher' },
      level: { value: '13', internalLevel: 13.4, verdict: 'miss', direction: 'lower' },
      artist: { value: 'Synth Artist', verdict: 'miss' },
    }
    window.localStorage.setItem(
      CHART_PUZZLE_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        games: {
          12: {
            guesses: [wrongGuess],
            hints: {
              wideAvailable: true,
              sheet: { type: 'std', level: '12+' },
              song: { genre: 'maimai', bpmBand: '160–179' },
            },
            answer: null,
            usedWide: true,
          },
        },
        streak: { current: 0, best: 0, lastSolved: null },
      }),
    )

    renderApp('/daily/chart', puzzle(12))
    const sheetLink = await screen.findByRole('link', { name: 'Chart: STD MASTER 12+' })
    expect(sheetLink.getAttribute('href')).toBe('/?constant=12.6-12.9&difficulties=master')

    const songLink = screen.getByRole('link', { name: 'Song: maimai · 160–179 BPM' })
    expect(songLink.getAttribute('href')).toBe('/?genre=maimai&filters=default')

    // Wrong guess 13.4 miss-lower proves <= 12.8; intersected with 12+ (12.6-12.9) yields 12.6-12.8
    const allLink = screen.getByRole('link', { name: /Search charts with all of this/ })
    expect(allLink.getAttribute('href')).toBe('/?genre=maimai&constant=12.6-12.8&difficulties=master')
  })

  it('omits duplicate combined search link when it matches the unlocked sheet chip href', async () => {
    vi.stubEnv('VITE_CHART_PUZZLE_ENABLED', 'true')
    window.localStorage.setItem(
      CHART_PUZZLE_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        games: {
          12: {
            guesses: [],
            hints: {
              wideAvailable: true,
              sheet: { type: 'std', level: '12+' },
              song: null,
            },
            answer: null,
            usedWide: true,
          },
        },
        streak: { current: 0, best: 0, lastSolved: null },
      }),
    )

    renderApp('/daily/chart', puzzle(12))
    const sheetLink = await screen.findByRole('link', { name: 'Chart: STD MASTER 12+' })
    expect(sheetLink.getAttribute('href')).toBe('/?constant=12.6-12.9&difficulties=master')
    expect(screen.queryByRole('link', { name: /Search charts with all of this/ })).toBeNull()
  })
})