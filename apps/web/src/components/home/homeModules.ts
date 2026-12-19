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
  { id: 'daily', to: '/daily', from: 'home' },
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