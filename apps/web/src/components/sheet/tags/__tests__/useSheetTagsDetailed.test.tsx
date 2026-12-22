import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { toV2Community } from '@gekichumai/dxdata/v2'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { setLoadedCatalogDocumentForTests } from '../../../../catalog/clientCatalog'
import { type CommunityLists, resetCommunityListsForTests } from '../../../../catalog/communityOverlay'
import { requestQueriesNamed } from '../../../../lib/query'
import type { FlattenedSheet } from '../../../../songs'

type Association = { id: number; tag_id: number; score: number }

const song = catalogSnapshot.songs[0]!
const [chart, otherChart] = song.sheets as [(typeof song.sheets)[number], (typeof song.sheets)[number]]
const sheet = { id: chart.id, songId: song.id, type: chart.type, difficulty: chart.difficulty } as FlattenedSheet

// `routeMissing`: the backend has no /tags/sheet yet, or was rolled back to a version without it
const state = vi.hoisted(() => ({ sheetTags: [] as Association[], routeMissing: false }))

// The sheet's associations as the backend answers them now
const sheetTagsResponse = () =>
  state.sheetTags.map((association) => ({
    ...association,
    song_id: song.id,
    sheet_type: chart.type,
    sheet_difficulty: chart.difficulty,
    created_at: '2026-11-08T00:00:00Z',
    created_by: 'user',
    upvotes: Math.max(association.score, 0),
    downvotes: Math.max(-association.score, 0),
  }))

// The edge-cached overlay: it keeps answering with the copy from before any write
const overlay = toV2Community(
  {
    tagGroups: [],
    tags: [
      { id: 1, localized_name: { en: 'Stamina' }, localized_description: { en: '' } },
      { id: 2, localized_name: { en: 'Trill' }, localized_description: { en: '' } },
    ],
    tagSongs: [
      { tag_id: 1, sheet_id: chart.id },
      { tag_id: 2, sheet_id: chart.id },
      { tag_id: 1, sheet_id: otherChart.id },
    ],
  },
  [],
)

const { useSheetTagsDetailed } = await import('../useSheetTagsDetailed')
const { useCombinedTags } = await import('../../../../models/useCombinedTags')

const fetchMock = vi.fn(async (request: RequestInfo | URL) => {
  const url = new URL(request instanceof Request ? request.url : String(request), 'http://localhost')
  if (!url.pathname.endsWith('/api/v1/tags/sheet')) return Response.json(overlay)
  return state.routeMissing
    ? Response.json({ code: 'NOT_FOUND', message: 'Not Found' }, { status: 404 })
    : Response.json(sheetTagsResponse())
})

const render = async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const hook = renderHook(() => ({ detailed: useSheetTagsDetailed(sheet), combined: useCombinedTags() }), { wrapper })
  await waitFor(() => {
    expect(hook.result.current.combined.data).toBeDefined()
    expect(queryClient.isFetching()).toBe(0)
  })
  // Reloads the shared list (here, a forced reload) and answers what the query cache now holds for it
  const reloadShared = async () => {
    await act(() => hook.result.current.combined.refetch())
    return queryClient.getQueriesData<CommunityLists>(requestQueriesNamed('community'))[0]?.[1]
  }
  return { ...hook, reloadShared }
}

const tagIdsOn = (tagSongs: readonly { sheet_id?: string; tag_id: number }[] | undefined, sheetId: string) =>
  (tagSongs ?? [])
    .filter((tagSong) => tagSong.sheet_id === sheetId)
    .map((tagSong) => tagSong.tag_id)
    .sort()

beforeEach(() => {
  resetCommunityListsForTests()
  setLoadedCatalogDocumentForTests(catalogSnapshot)
  state.routeMissing = false
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
afterAll(() => {
  resetCommunityListsForTests()
  setLoadedCatalogDocumentForTests(catalogSnapshot)
})

describe('useSheetTagsDetailed refresh', () => {
  it('drops a removed association from the shared tag list, also after it reloads', async () => {
    state.sheetTags = [
      { id: 10, tag_id: 1, score: 1 },
      { id: 11, tag_id: 2, score: -2 },
    ]
    const { result, reloadShared } = await render()
    await waitFor(() => expect(tagIdsOn(result.current.combined.data?.tagSongs, chart.id)).toEqual([1, 2]))

    state.sheetTags = [{ id: 11, tag_id: 2, score: -2 }]
    await act(() => result.current.detailed.refresh())
    await waitFor(() => expect(tagIdsOn(result.current.combined.data?.tagSongs, chart.id)).toEqual([2]))

    // A reload of the shared list (here, a forced one) gets the stale edge copy again; the removal stays
    const reloaded = await reloadShared()
    expect(tagIdsOn(reloaded?.tagSongs, chart.id)).toEqual([2])
    expect(tagIdsOn(reloaded?.tagSongs, otherChart.id)).toEqual([1])
  })

  it('drops an association a vote buries, and brings it back when a vote lifts it', async () => {
    state.sheetTags = [
      { id: 10, tag_id: 1, score: 1 },
      { id: 11, tag_id: 2, score: -2 },
    ]
    const { result, reloadShared } = await render()

    state.sheetTags = [
      { id: 10, tag_id: 1, score: 1 },
      { id: 11, tag_id: 2, score: -3 },
    ]
    await act(() => result.current.detailed.refresh())
    await waitFor(() => expect(tagIdsOn(result.current.combined.data?.tagSongs, chart.id)).toEqual([1]))
    expect(tagIdsOn((await reloadShared())?.tagSongs, chart.id)).toEqual([1])

    state.sheetTags = [
      { id: 10, tag_id: 1, score: 1 },
      { id: 11, tag_id: 2, score: -2 },
    ]
    await act(() => result.current.detailed.refresh())
    await waitFor(() => expect(tagIdsOn(result.current.combined.data?.tagSongs, chart.id)).toEqual([1, 2]))
  })
})

describe('useSheetTagsDetailed without the per-sheet route', () => {
  const tagIds = (entries: readonly { tag: { id: number } }[]) => entries.map((entry) => entry.tag.id).sort()

  it("shows the shared list's tags, without votes, when the route answers 404", async () => {
    state.routeMissing = true
    const { result } = await render()

    expect(tagIds(result.current.detailed.data)).toEqual([1, 2])
    expect(result.current.detailed.data.map((entry) => entry.association)).toEqual([null, null])
    expect(result.current.detailed.isLoading).toBe(false)
  })

  it('keeps the shared list as it is when the read after a write fails', async () => {
    state.sheetTags = [{ id: 10, tag_id: 1, score: 1 }]
    const { result } = await render()
    expect(tagIds(result.current.detailed.data)).toEqual([1])

    state.routeMissing = true
    await act(() => result.current.detailed.refresh())
    expect(tagIdsOn(result.current.combined.data?.tagSongs, chart.id)).toEqual([1, 2])
  })
})