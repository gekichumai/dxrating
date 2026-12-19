import { getRouteApi, useLocation } from '@tanstack/react-router'
import type { FC, ReactNode } from 'react'
import { NotFoundContent } from '@/components/global/NotFoundContent'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { SheetImage } from '@/components/sheet/SheetListItem'
import { songHubChartAnchor } from '@/components/sheet/sheetLinks'
import { SongBackLink } from '@/components/song/SongBackLink'
import { SongChartsTable } from '@/components/song/hub/SongChartsTable'
import { SongHubRelated } from '@/components/song/hub/SongHubRelated'
import { GenreLink, NameSearchLink, VersionLink } from '@/components/song/SongFactLink'
import { useSongSheets } from './useSongSheets'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'

const routeApi = getRouteApi('/songs_/$songId')

/**
 * `/songs/<id>`: the song's facts (artist, genre, BPM, version, aliases), every chart of it in one table, and links into the
 * rest of the site (the rating calculator, internal level tables, version pages, plates, neighbouring songs)
 */
export const SongHubPage: FC = () => {
  const { songId } = routeApi.useParams()
  const { links } = routeApi.useLoaderData()
  const locale = useLocale()
  const { song, searchAcronyms, flattenedSheets } = useSongSheets(songId)
  // A link to one chart (`#chart-dx-master`, from the constant tables or the recent charts) highlights its row
  const hash = useLocation({ select: (location) => location.hash })
  const activeSheetId = hash ? flattenedSheets.find((sheet) => songHubChartAnchor(sheet) === hash)?.id : undefined

  if (!song) {
    return <NotFoundContent />
  }

  const aliases = [...new Set(searchAcronyms)].filter((alias) => alias && alias !== song.title)
  // The artist, genre and version lead to the songs that share them: a search, a filtered list, a version page
  const facts: { key: string; label: string; value: ReactNode }[] = [
    {
      key: 'artist',
      label: m.sheet_details_songArtist({}, { locale }),
      value: (
        <NameSearchLink songId={song.id} surface="song_hub" fact="artist" name={song.artist}>
          <span lang="ja" translate="no">
            {song.artist}
          </span>
        </NameSearchLink>
      ),
    },
    ...(song.category
      ? [
          {
            key: 'genre',
            label: m.sheet_details_category({}, { locale }),
            value: (
              <GenreLink songId={song.id} surface="song_hub" genre={song.category}>
                <span lang="ja">{song.category}</span>
              </GenreLink>
            ),
          },
        ]
      : []),
    ...(song.bpm ? [{ key: 'bpm', label: m.sheet_details_bpm({}, { locale }), value: String(song.bpm) }] : []),
    ...(song.version
      ? [
          {
            key: 'version',
            label: m.song_hub_version({}, { locale }),
            value: <VersionLink songId={song.id} surface="song_hub" version={song.version} />,
          },
        ]
      : []),
  ]

  return (
    // Desktop (lg+): the song facts become a sticky left column and the charts table takes the rest of the width
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-global flex flex-col gap-4 lg:max-w-6xl lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start">
      <SongBackLink className="self-start justify-self-start -ml-2 -mb-2 lg:col-span-2" />

      <MaterialSurface as="header" className="p-3 flex gap-3 items-start lg:flex-col lg:sticky lg:top-4">
        <SheetImage
          songId={song.id}
          size="large"
          alt={m.sheet_coverArtAlt({ title: song.title }, { locale })}
          className="h-20 w-20 shrink-0 rounded-lg overflow-hidden outline outline-1 -outline-offset-1 outline-black/10 lg:w-full lg:h-auto lg:aspect-square"
        />
        <div className="min-w-0 flex flex-col gap-1 lg:w-full">
          <h1
            lang="ja"
            translate="no"
            className="m-0 text-xl font-semibold leading-tight text-fg-1 break-words text-balance"
          >
            {song.title}
          </h1>
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
            {facts.map((fact) => (
              <div key={fact.key} className="contents" data-testid={`song-hub-${fact.key}`}>
                <dt className="text-fg-2">{fact.label}</dt>
                <dd className="m-0 min-w-0 break-words num text-fg-1">{fact.value}</dd>
              </div>
            ))}
            {aliases.length > 0 && (
              <div className="contents" data-testid="song-hub-aliases">
                <dt className="text-fg-2">{m.song_hub_aliases({}, { locale })}</dt>
                <dd className="m-0 min-w-0 break-words text-fg-1">{aliases.join(' / ')}</dd>
              </div>
            )}
          </dl>
        </div>
      </MaterialSurface>

      {/* One column of its own on desktop, so the song facts stay sticky beside all of it */}
      <div className="min-w-0 flex flex-col gap-4">
        <SongChartsTable songId={song.id} sheets={flattenedSheets} activeSheetId={activeSheetId} />
        <SongHubRelated songId={song.id} links={links} />
      </div>
    </div>
  )
}