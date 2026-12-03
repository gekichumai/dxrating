import type { FC, ReactNode } from 'react'
import { constantTablePath } from '@/components/chartDiscovery/constantTables'
import { versionPagePath } from '@/components/chartDiscovery/versionPages'
import { difficultyTextClassName, difficultyTextStyle } from '@/components/completion/TableChrome'
import { InternalLink } from '@/components/global/InternalLink'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { platePath, plateScript } from '@/components/plates/plateData'
import { SheetImage } from '@/components/sheet/SheetListItem'
import { getSheetTitleLabel } from '@/components/song/sheetDisplay'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { m } from '@/paraglide/messages'
import type { SongHubLinks } from './songHubLinks'

type LinkTarget = Parameters<typeof captureAnalyticsEvent<'song_hub_link_clicked'>>[1]['target']

type Track = (target: LinkTarget) => void

const Arrow = () => <span aria-hidden> →</span>

/** The single-chart rating of the song's main chart at SSS+, and the way to the rating calculator */
const RatingLine: FC<{ chart: NonNullable<SongHubLinks['mainChart']>; track: Track }> = ({ chart, track }) => {
  const locale = useLocale()
  return (
    <MaterialSurface
      variant="thin"
      className="px-4 py-3 text-sm text-fg-1 flex flex-wrap items-center gap-x-3 gap-y-1"
      data-testid="song-hub-rating-line"
    >
      <span className="num">
        {m.song_hub_ratingLine(
          {
            sheet: getSheetTitleLabel(chart, locale),
            constant: chart.constant,
            rating: String(chart.ratingSssPlus),
          },
          { locale },
        )}
      </span>
      <InternalLink href="/rating" className="link" onClick={() => track('rating')}>
        {m.song_hub_ratingLink({}, { locale })}
        <Arrow />
      </InternalLink>
    </MaterialSurface>
  )
}

const RelatedPages: FC<{ links: SongHubLinks; track: Track }> = ({ links, track }) => {
  const locale = useLocale()
  const items: { key: string; href: string; target: LinkTarget; label: ReactNode }[] = [
    ...links.constantLevels.map((level) => ({
      key: `constants-${level}`,
      href: constantTablePath(level),
      target: 'constants' as const,
      label: m.constants_chartLink({ level }, { locale }),
    })),
    ...links.versions.map((version) => ({
      key: `version-${version}`,
      href: versionPagePath(version),
      target: 'version' as const,
      label: m.versions_chartLink({ version }, { locale }),
    })),
    ...links.plates.map((plate) => ({
      key: `plate-${plate.id}`,
      href: platePath(plate.id),
      target: 'plate' as const,
      label: m.plates_title({ plate: plate.names[plateScript(locale)] }, { locale }),
    })),
  ]
  if (items.length === 0) return null

  return (
    <MaterialSurface as="nav" className="p-3 flex flex-col gap-2" aria-labelledby="song-hub-related-heading">
      <h2 id="song-hub-related-heading" className="section-title m-0">
        {m.song_relatedPages({}, { locale })}
      </h2>
      <ul className="m-0 p-0 list-none flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
        {items.map((item) => (
          <li key={item.key}>
            <InternalLink href={item.href} className="link" onClick={() => track(item.target)}>
              {item.label}
              <Arrow />
            </InternalLink>
          </li>
        ))}
      </ul>
    </MaterialSurface>
  )
}

/** The songs next to the main chart in its internal level table, linked to their hubs */
const Neighbours: FC<{ links: SongHubLinks; track: Track }> = ({ links, track }) => {
  const locale = useLocale()
  if (!links.mainChart || links.neighbours.length === 0) return null

  return (
    <MaterialSurface as="section" className="p-3 flex flex-col gap-2" aria-labelledby="song-hub-neighbours-heading">
      <h2 id="song-hub-neighbours-heading" className="section-title m-0 num">
        {m.song_hub_neighboursTitle({ constant: links.mainChart.constant }, { locale })}
      </h2>
      <ul className="m-0 p-0 list-none grid grid-cols-1 sm:grid-cols-2 gap-x-2">
        {links.neighbours.map((neighbour) => (
          <li key={neighbour.songId} className="min-w-0">
            <InternalLink
              href={`/songs/${encodeURIComponent(neighbour.songId)}`}
              onClick={() => track('neighbour')}
              className="flex items-center gap-2 -mx-1 px-1 py-1 rounded-[var(--radius-sm)] text-inherit no-underline transition-[background-color] duration-150 hover:bg-black/4"
            >
              <SheetImage songId={neighbour.songId} size="small" alt="" />
              <span className="min-w-0 flex flex-col">
                <span lang="ja" translate="no" className="truncate text-sm font-semibold text-fg-1">
                  {neighbour.title}
                </span>
                <span
                  className={`text-xs font-semibold num ${difficultyTextClassName}`}
                  style={difficultyTextStyle(neighbour.difficulty)}
                >
                  {getSheetTitleLabel(neighbour, locale)} {neighbour.constant}
                </span>
              </span>
            </InternalLink>
          </li>
        ))}
      </ul>
    </MaterialSurface>
  )
}

/**
 * Below a song hub's charts: what its main chart is worth toward a rating, the tables, version pages and plates its
 * charts are on, and the songs beside it in the internal level table. Rendered on the server from loader data, so
 * crawlers get every link.
 */
export const SongHubRelated: FC<{ songId: string; links: SongHubLinks }> = ({ songId, links }) => {
  const track: Track = (target) => captureAnalyticsEvent('song_hub_link_clicked', { song_id: songId, target })

  return (
    <>
      {links.mainChart && <RatingLine chart={links.mainChart} track={track} />}
      <RelatedPages links={links} track={track} />
      <Neighbours links={links} track={track} />
    </>
  )
}