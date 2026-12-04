import type { VersionEnum } from '@gekichumai/dxdata'
import clsx from 'clsx'
import type { FC, ReactNode } from 'react'
import { constantTableLevelOf, constantTablePath } from '@/components/chartDiscovery/constantTables'
import { versionPagePath, versionSlug } from '@/components/chartDiscovery/versionPages'
import { InternalLink } from '@/components/global/InternalLink'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { m } from '@/paraglide/messages'
import { genreListPath, isGenre, nameSearchPath } from './songFactPaths'

type FactEvent = Parameters<typeof captureAnalyticsEvent<'song_fact_link_clicked'>>[1]
export type SongFactKind = FactEvent['fact']
export type SongFactSurface = FactEvent['surface']

const FactLink: FC<{
  href: string
  title: string
  fact: SongFactKind
  surface: SongFactSurface
  songId: string
  className?: string
  children: ReactNode
}> = ({ href, title, fact, surface, songId, className, children }) => (
  <InternalLink
    href={href}
    title={title}
    className={clsx('fact-link', className)}
    onClick={() => captureAnalyticsEvent('song_fact_link_clicked', { song_id: songId, fact, surface })}
  >
    {children}
  </InternalLink>
)

type FactProps = { songId: string; surface: SongFactSurface; className?: string; children?: ReactNode }

/** An artist or chart designer, linked to the chart search for that name */
export const NameSearchLink: FC<FactProps & { name: string; fact: 'artist' | 'designer' }> = ({
  name,
  fact,
  children,
  ...props
}) => {
  const locale = useLocale()
  const href = nameSearchPath(name)
  if (!href) return <span className={props.className}>{children ?? name}</span>
  return (
    <FactLink {...props} fact={fact} href={href} title={m.song_factLink_search({ name }, { locale })}>
      {children ?? name}
    </FactLink>
  )
}

/** A genre, linked to the chart search filtered to it; a value the filter does not know stays text */
export const GenreLink: FC<FactProps & { genre: string }> = ({ genre, children, className, ...props }) => {
  const locale = useLocale()
  if (!isGenre(genre)) return <span className={className}>{children ?? genre}</span>
  return (
    <FactLink
      {...props}
      className={className}
      fact="genre"
      href={genreListPath(genre)}
      title={m.song_factLink_genre({ genre }, { locale })}
    >
      {children ?? genre}
    </FactLink>
  )
}

/** A game version, linked to its page of new songs; a version without a page stays text */
export const VersionLink: FC<FactProps & { version: VersionEnum }> = ({ version, children, className, ...props }) => {
  const locale = useLocale()
  if (!versionSlug(version)) return <span className={className}>{children ?? version}</span>
  return (
    <FactLink
      {...props}
      className={className}
      fact="version"
      href={versionPagePath(version)}
      title={m.versions_chartLink({ version }, { locale })}
    >
      {children ?? version}
    </FactLink>
  )
}

/** An internal level, linked to the internal level table of its level (13+, 14 …); a level without a table stays text */
export const ConstantLink: FC<FactProps & { level: string }> = ({ level, children, className, ...props }) => {
  const locale = useLocale()
  const table = constantTableLevelOf(level)
  if (!table) return <span className={className}>{children}</span>
  return (
    <FactLink
      {...props}
      className={className}
      fact="constant"
      href={constantTablePath(table)}
      title={m.constants_chartLink({ level: table }, { locale })}
    >
      {children}
    </FactLink>
  )
}