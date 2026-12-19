import type { DifficultyEnum, TypeEnum } from '@gekichumai/dxdata'
import { DEFAULT_LOCALE, type SupportedLocale, localizePath } from '@/setup/locale'

type SheetLinkTarget = {
  songId: string
  type: TypeEnum
  difficulty: DifficultyEnum | string
}

export const buildSheetPath = (sheet: SheetLinkTarget): string =>
  `/songs/${encodeURIComponent(sheet.songId)}/${encodeURIComponent(sheet.type)}/${encodeURIComponent(sheet.difficulty)}`

/** Path of a chart's tolerance calculator (`/songs/<id>/<type>/<difficulty>/tolerance`) */
export const buildSheetTolerancePath = (sheet: SheetLinkTarget): string => `${buildSheetPath(sheet)}/tolerance`

/** A chart's absolute URL, in a language (`/ja/songs/…`; English unprefixed) */
export const buildSheetLink = (
  sheet: SheetLinkTarget,
  origin = typeof window === 'undefined' ? 'https://dxrating.net' : window.location.origin,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string => {
  const url = new URL(localizePath(buildSheetPath(sheet), locale), origin)
  return url.toString()
}

/**
 * The link the chart dialog's "Copy link" button copies: the chart's URL, tagged `utm_source=chart_link` and
 * `utm_medium=share` so a visit from a pasted link is attributed to it. posthog-js records `utm_*` from the landing URL
 * as event properties before `before_send` strips the query (`sanitizeAnalyticsUrl`).
 */
export const buildSheetShareLink = (
  sheet: SheetLinkTarget,
  origin?: string,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string => {
  const url = new URL(buildSheetLink(sheet, origin, locale))
  url.searchParams.set('utm_source', 'chart_link')
  url.searchParams.set('utm_medium', 'share')
  return url.toString()
}

/** Path of a song's hub page (`/songs/<id>`): every chart of the song in one table */
export const songHubPath = (songId: string): string => `/songs/${encodeURIComponent(songId)}`

/** The id of a chart's row in its song hub's table (`chart-dx-master`), which a hub link's hash names */
export const songHubChartAnchor = (sheet: Pick<SheetLinkTarget, 'type' | 'difficulty'>): string =>
  `chart-${sheet.type}-${sheet.difficulty}`

/**
 * A link to one chart that lands on its song hub (`/songs/<id>#chart-dx-master`), the URL chart pages name as their
 * canonical. The hub scrolls to that chart's row and highlights it; the row links on to the chart page. Lists of charts
 * link here, so their links agree with the canonical.
 */
export const buildSongHubChartPath = (sheet: SheetLinkTarget): string =>
  `${songHubPath(sheet.songId)}#${encodeURIComponent(songHubChartAnchor(sheet))}`