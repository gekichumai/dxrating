import { DifficultyEnum, TypeEnum } from '@gekichumai/dxdata'
import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import { buildCatalogSlice, toCatalogMeta } from '@/catalog/catalogSource'
import { CatalogSliceProvider } from '@/catalog/CatalogContext'
import { LocaleProvider } from '@/i18n/LocaleProvider'
import type { SupportedLocale } from '@/setup/locale'

const route = vi.hoisted(() => ({ songId: '', loaderData: undefined as unknown }))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  getRouteApi: () => ({ useParams: () => ({ songId: route.songId }), useLoaderData: () => route.loaderData }),
  // InternalLink renders a plain anchor without a router
  useRouter: () => undefined,
  useCanGoBack: () => false,
  useSearch: () => ({}),
  // A server render never sees the URL's hash
  useLocation: ({ select }: { select: (location: { hash: string }) => unknown }) => select({ hash: '' }),
  Link: ({
    to,
    params = {},
    children,
    className,
  }: {
    to: string
    params?: Record<string, string>
    children: ReactNode
    className?: string
  }) => (
    <a href={to.replace(/\$(\w+)/g, (_, name: string) => params[name] ?? '')} className={className}>
      {children}
    </a>
  ),
}))

const { Route } = await import('../songs_.$songId')
const { SongHubPage } = await import('@/pages/SongHubPage')

type Loader = (ctx: { params: { songId: string } }) => Promise<typeof route.loaderData>
const loader = Route.options.loader as unknown as Loader

/** A current song with a DX Master in the 13+ table, as most organic song landers see */
const song = catalogSnapshot.songs.find((candidate) =>
  candidate.sheets.some(
    (sheet) =>
      sheet.type === TypeEnum.DX &&
      sheet.difficulty === DifficultyEnum.Master &&
      sheet.level === '13+' &&
      sheet.serverIds.includes('jp'),
  ),
)!

const renderHub = async (locale: SupportedLocale) => {
  route.songId = song.id
  route.loaderData = await loader({ params: { songId: song.id } })
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <LocaleProvider initialLocale={locale}>
        <CatalogSliceProvider slice={buildCatalogSlice(toCatalogMeta(catalogSnapshot), [song])}>
          <SongHubPage />
        </CatalogSliceProvider>
      </LocaleProvider>
    </QueryClientProvider>,
  )
}

const hrefsOf = (html: string) => [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((match) => match[1])

describe('song hub links (server render)', () => {
  it('links into the tables, version pages, plates, other songs and the rating calculator', async () => {
    const hrefs = hrefsOf(await renderHub('en'))

    expect(hrefs.some((href) => href.startsWith('/constants/'))).toBe(true)
    expect(hrefs.some((href) => href.startsWith('/versions/'))).toBe(true)
    expect(hrefs.some((href) => href.startsWith('/plates/'))).toBe(true)
    expect(hrefs).toContain('/rating')
    const otherSongs = hrefs.filter((href) => href.startsWith('/songs/') && !href.startsWith(`/songs/${song.id}`))
    expect(otherSongs.length).toBeGreaterThanOrEqual(1)
  })

  it('keeps the contextual links to about 20, besides the song’s own charts and its facts', async () => {
    const hrefs = hrefsOf(await renderHub('en'))
    const ownCharts = hrefs.filter((href) => href.startsWith(`/songs/${song.id}/`))
    // The facts' searches (artist, genre, each chart's designer) are the song's own data, not related pages
    const contextual = hrefs.filter((href) => !href.startsWith(`/songs/${song.id}/`) && !href.startsWith('/?'))

    expect(ownCharts.length).toBeGreaterThan(0)
    expect(contextual.length).toBeLessThanOrEqual(20)
  })

  it('links the artist, the chart designers, the genre and the version to the songs that share them', async () => {
    const hrefs = hrefsOf(await renderHub('ja'))
    const designers = new Set(
      song.sheets.map((sheet) => sheet.noteDesigner?.trim()).filter((name) => name && name !== '-'),
    )

    expect(hrefs).toContain(`/ja?q=${encodeURIComponent(song.artist)}`)
    for (const designer of designers) expect(hrefs).toContain(`/ja?q=${encodeURIComponent(designer!)}`)
    expect(hrefs).toContain(`/ja?genre=${encodeURIComponent(song.category)}`)
    expect(hrefs.some((href) => href.startsWith('/ja/versions/'))).toBe(true)
  })

  it('links in the page’s language and states the chart rating at SSS+', async () => {
    const html = await renderHub('ja')
    const hrefs = hrefsOf(html)

    expect(hrefs).toContain('/ja/rating')
    expect(hrefs.some((href) => href.startsWith('/ja/constants/'))).toBe(true)
    expect(html).toMatch(/SSS\+（100\.5%）で単曲レート\d{3}です。/)
  })
})