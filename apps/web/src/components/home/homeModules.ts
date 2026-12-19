import type { SongCatalogDocument } from '@gekichumai/dxdata'
import type { LinkProps } from '@tanstack/react-router'
import { buildRecentChartLinks } from '@/components/chartDiscovery/recentCharts'

/** Covers shown below lg, where the strip scrolls one row */
export const HOME_RECENT_SONG_LIMIT_MOBILE = 8
/** Covers shown from lg to xl (a 968px row fits 10) */
export const HOME_RECENT_SONG_LIMIT_LG = 10
/** Covers rendered in total; all show from xl, where the 1248px hub fits 13 in one row */
export const HOME_RECENT_SONG_LIMIT = 13

export type HomeRecentSong = {
  songId: string
  title: string
  imageName: string
  href: string
  releaseDate?: string
}

/** The newest songs of the catalog, one card per song (linking its newest chart). User-agnostic: safe in cached HTML */
export const buildHomeRecentSongs = (
  document: SongCatalogDocument,
  limit = HOME_RECENT_SONG_LIMIT,
): HomeRecentSong[] => {
  const songs: HomeRecentSong[] = []
  const seen = new Set<string>()
  for (const chart of buildRecentChartLinks(document)) {
    if (chart.isTypeUtage || seen.has(chart.songId)) continue
    seen.add(chart.songId)
    songs.push({
      songId: chart.songId,
      title: chart.title,
      imageName: chart.imageName,
      href: `/songs/${encodeURIComponent(chart.songId)}`,
      releaseDate: chart.releaseDate,
    })
    if (songs.length >= limit) break
  }
  return songs
}

export type HomeFeatureId =
  | 'rating'
  | 'daily'
  | 'plates'
  | 'constants'
  | 'level_progress'
  | 'toplists'
  | 'tolerance'
  | 'rating_tools'
  | 'recommend'
  | 'random'
  | 'recent'
  | 'trending'
  | 'versions'

/**
 * `to` is checked against the generated route tree, so a card can only point at a route that exists. `from` tells the
 * page which link opened it (only the daily puzzle reads one: components/daily/dailyPuzzleEntry.ts)
 */
export type HomeFeature = { id: HomeFeatureId; to: NonNullable<LinkProps['to']>; from?: 'home' }

export const HOME_FEATURES: readonly HomeFeature[] = [
  { id: 'rating', to: '/rating' },
  { id: 'plates', to: '/plates' },
  { id: 'constants', to: '/constants' },
  { id: 'level_progress', to: '/me/progress' },
  { id: 'toplists', to: '/me/records' },
  { id: 'recommend', to: '/me/recommend' },
  { id: 'tolerance', to: '/tools/tolerance' },
  { id: 'rating_tools', to: '/tools/rating' },
  { id: 'random', to: '/random' },
  { id: 'recent', to: '/charts/recent' },
  { id: 'trending', to: '/charts/trending' },
  { id: 'versions', to: '/versions' },
]

/** The daily song puzzle's card (gekichumai/meta#99), shown in the B50 card's slot while its flag is on */
export const HOME_DAILY_FEATURE: HomeFeature = { id: 'daily', to: '/daily', from: 'home' }

/**
 * The feature cards to show. The daily puzzle takes the B50 card's slot only once its flag is known to be on: the
 * server render and the first client render (flag still unknown) keep the B50 card, so the grid never has a gap and
 * the cached HTML stays the same for everyone. The B50 page stays one tap away in the top navigation.
 */
export const homeFeatures = (dailyPuzzleEnabled: boolean | undefined): readonly HomeFeature[] =>
  dailyPuzzleEnabled === true
    ? HOME_FEATURES.map((feature) => (feature.id === 'rating' ? HOME_DAILY_FEATURE : feature))
    : HOME_FEATURES