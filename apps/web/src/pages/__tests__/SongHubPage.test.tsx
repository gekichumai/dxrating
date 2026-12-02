import { VersionEnum } from '@gekichumai/dxdata'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { buildSongHubLinks } from '@/components/song/hub/songHubLinks'
import { SongHubPage } from '../SongHubPage'

// WWW, by its public song ID
const routeState = vi.hoisted(() => ({ params: { songId: 'dsng_d3kkdkrcqj' }, loaderData: {} as unknown }))

vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({
    useParams: () => routeState.params,
    useSearch: () => ({}),
    useLoaderData: () => routeState.loaderData,
  }),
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
  SongChartsTable: ({ songId, sheets }: { songId: string; sheets: unknown[] }) => (
    <section aria-label="All charts" data-song-id={songId} data-sheets={sheets.length} />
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

  it('renders the not-found content for an unknown song', () => {
    routeState.params = { songId: 'dsng_unknown' }
    render(<SongHubPage />)
    expect(screen.queryByRole('heading', { level: 1, name: 'WWW' })).toBeNull()
    routeState.params = { songId: 'dsng_d3kkdkrcqj' }
  })
})