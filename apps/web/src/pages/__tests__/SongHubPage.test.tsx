import { VersionEnum } from '@gekichumai/dxdata'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vite-plus/test'
import { buildSongHubLinks } from '@/components/song/hub/songHubLinks'
import { SongHubPage } from '../SongHubPage'

// WWW, by its public song ID
const routeState = vi.hoisted(() => ({
  params: { songId: 'dsng_d3kkdkrcqj' },
  loaderData: {} as unknown,
  location: { hash: '' },
}))

vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({
    useParams: () => routeState.params,
    useSearch: () => ({}),
    useLoaderData: () => routeState.loaderData,
  }),
  useLocation: ({ select }: { select: (location: { hash: string }) => unknown }) => select(routeState.location),
  useCanGoBack: () => false,
  useRouter: () => ({ history: { back: vi.fn() }, navigate: vi.fn() }),
}))

vi.mock('@/models/context/useAppContext', () => ({
  useAppContext: () => ({ region: 'jp' }),
  useAppContextDXDataVersion: () => VersionEnum.CiRCLEPLUS,
}))

vi.mock('@/models/useServerAliases', () => ({
  useServerAliases: () => ({ data: [{ song_id: 'dsng_d3kkdkrcqj', name: 'test-alias' }] }),
}))

vi.mock('@/components/song/hub/SongChartsTable', () => ({
  SongChartsTable: ({
    songId,
    sheets,
    activeSheetId,
  }: {
    songId: string
    sheets: unknown[]
    activeSheetId?: string
  }) => (
    <section
      aria-label="All charts"
      data-song-id={songId}
      data-sheets={sheets.length}
      data-active-sheet-id={activeSheetId}
    />
  ),
}))

describe('SongHubPage', () => {
  it('shows the title, artist, BPM, version and aliases above the all-charts table', () => {
    const song = catalogSnapshot.songs.find((candidate) => candidate.id === 'dsng_d3kkdkrcqj')!
    routeState.loaderData = { song, links: buildSongHubLinks(catalogSnapshot, song) }
    const { container } = render(<SongHubPage />)

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('WWW')
    expect(within(screen.getByTestId('song-hub-artist')).getAllByText(/.+/).length).toBeGreaterThan(1)
    expect(screen.getByTestId('song-hub-bpm').textContent).toMatch(/BPM\d+/)
    expect(screen.getByTestId('song-hub-version')).toBeTruthy()
    expect(screen.getByTestId('song-hub-aliases').textContent).toContain('test-alias')

    const table = screen.getByLabelText('All charts')
    expect(table.getAttribute('data-song-id')).toBe('dsng_d3kkdkrcqj')
    expect(Number(table.getAttribute('data-sheets'))).toBeGreaterThan(0)
    // The facts come first in the document
    const header = container.querySelector('header')!
    expect(header.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The links into the rest of the site follow the table
    const related = screen.getByRole('navigation', { name: 'Related pages' })
    expect(table.compareDocumentPosition(related) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('link', { name: /Calculate your rating and B50/ }).getAttribute('href')).toBe('/rating')
  })

  it("highlights the chart a link's hash names, and none for a hash that names no chart of the song", () => {
    const song = catalogSnapshot.songs.find((candidate) => candidate.id === 'dsng_d3kkdkrcqj')!
    const master = song.sheets.find((sheet) => sheet.type === 'dx' && sheet.difficulty === 'master')!
    routeState.loaderData = { song, links: buildSongHubLinks(catalogSnapshot, song) }

    routeState.location = { hash: 'chart-dx-master' }
    const { unmount } = render(<SongHubPage />)
    expect(screen.getByLabelText('All charts').getAttribute('data-active-sheet-id')).toBe(master.id)
    unmount()

    routeState.location = { hash: 'chart-utage-【宴】' }
    render(<SongHubPage />)
    expect(screen.getByLabelText('All charts').hasAttribute('data-active-sheet-id')).toBe(false)
    routeState.location = { hash: '' }
  })

  it('renders the not-found content for an unknown song', () => {
    routeState.params = { songId: 'dsng_unknown' }
    render(<SongHubPage />)
    expect(screen.queryByRole('heading', { level: 1, name: 'WWW' })).toBeNull()
    routeState.params = { songId: 'dsng_d3kkdkrcqj' }
  })
})