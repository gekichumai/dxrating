import { buildLocalizedUrl } from '@/utils/alternateLinks'

/** The DXRating iOS app on the App Store. The storefront-less URL redirects to the visitor's own storefront. */
export const IOS_APP_STORE_ID = '6797069834'
export const IOS_APP_STORE_URL = `https://apps.apple.com/app/id${IOS_APP_STORE_ID}`
/** The DXRating App Clip (dxrating-ios `DXRatingClip`), which opens shared song and chart links without the full app. */
export const IOS_APP_CLIP_BUNDLE_ID = 'net.dxrating.ios.Clip'

/**
 * Song and chart pages handled by `DXRatingClip` (`WebSongLink` in dxrating-ios): `/songs/<id>`,
 * `/songs/<id>/<type>/<difficulty>`, and legacy `/<song>/<type>/<difficulty>` links. Chart tolerance pages
 * (`/songs/<id>/<type>/<difficulty>/tolerance`) are excluded.
 */
const IOS_APP_CLIP_PAGES = [/^\/songs\/[^/]+(?:\/[^/]+\/[^/]+)?$/, /^\/[^/]+\/(?:std|dx|utage)\/[^/]+$/]

/**
 * The pages the iOS app has a screen for, as `AppRouter.open` routes them (dxrating-ios
 * `Core/Navigation/AppRouter.swift`): the home page (Search), songs and their charts, the legacy
 * `/<song>/<type>/<difficulty>` chart links, and the Discover, Search, Rating, Account and Privacy Policy tabs.
 */
const IOS_APP_PAGES = [
  ...IOS_APP_CLIP_PAGES,
  /^\/$/,
  /^\/charts\/(?:recent|trending)$/,
  /^\/search$/,
  /^\/rating$/,
  /^\/account$/,
  /^\/privacy-policy$/,
]

type Page = {
  /** The router's pathname, without the language prefix */
  pathname: string
  search?: Record<string, unknown>
}

/**
 * The Smart App Banner's `app-argument` for a page: the URL the app opens when the visitor taps "Open", so it lands on
 * the song or chart they were looking at instead of its home screen. It is the unprefixed URL, which every version of
 * the app routes (the app shows its own language). Pages the app has no screen for get none, so "Open" opens the app
 * rather than this page in a web view inside it.
 */
export const buildIosAppArgument = ({ pathname, search }: Page): string | undefined => {
  if (!IOS_APP_PAGES.some((page) => page.test(pathname))) return undefined
  // The meta's content is a comma-separated list, so a comma in a song name or a query must not end the URL
  return buildLocalizedUrl({ pathname, search }).replaceAll(',', '%2C')
}

/** Whether `pathname` (without the language prefix) has an App Clip screen in `DXRatingClip`. */
export const supportsIosAppClip = (pathname: string): boolean => IOS_APP_CLIP_PAGES.some((page) => page.test(pathname))

/** The content of the Smart App Banner's `apple-itunes-app` meta for a page, or for no page in particular */
export const buildAppleItunesAppMeta = (page?: Page) => {
  const parts = [`app-id=${IOS_APP_STORE_ID}`]
  if (page && supportsIosAppClip(page.pathname)) {
    parts.push(`app-clip-bundle-id=${IOS_APP_CLIP_BUNDLE_ID}`)
  }
  const argument = page && buildIosAppArgument(page)
  if (argument) {
    parts.push(`app-argument=${argument}`)
  }
  return parts.join(', ')
}
