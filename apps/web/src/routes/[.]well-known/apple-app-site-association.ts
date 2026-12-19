import { createFileRoute } from '@tanstack/react-router'
import { LOCALE_PATH_PREFIXES } from '@/setup/locale'

const APP_ID = 'F25GFFJL49.net.dxrating.ios'
/** The App Clip (dxrating-ios `DXRatingClip`), which opens shared song links without the app installed */
const APP_CLIP_ID = 'F25GFFJL49.net.dxrating.ios.Clip'

/** The pages the app has a screen for, which every language's URL of them opens too */
const PAGE_PATHS = [
  // The home page is the chart search; `/search` stays for links shared before it moved.
  '/',
  '/songs/*',
  '/charts/recent',
  '/charts/trending',
  '/search',
  '/rating',
  '/account',
  '/privacy-policy',
]

/**
 * The same pages under each language's prefix (`/ja/songs/*`, meta#52), which canonical and shared links carry. The
 * app drops the prefix before routing (dxrating-ios#281). The home page is `/ja`, with or without the slash.
 */
const LOCALIZED_PAGE_PATHS = Object.values(LOCALE_PATH_PREFIXES).flatMap((prefix) =>
  PAGE_PATHS.flatMap((path) => (path === '/' ? [`/${prefix}`, `/${prefix}/`] : [`/${prefix}${path}`])),
)

const APP_PATHS = [
  ...PAGE_PATHS,
  '/io/import/lxns/oauth_callback',
  // Legacy chart links (`/<song>/<type>/<difficulty>`); `*` spans segments, so these also match localized ones
  '/*/std/*',
  '/*/dx/*',
  '/*/utage/*',
  ...LOCALIZED_PAGE_PATHS,
]

export function buildAppleAppSiteAssociation() {
  return JSON.stringify({
    applinks: {
      apps: [],
      details: [
        {
          appID: APP_ID,
          paths: APP_PATHS,
        },
      ],
    },
    webcredentials: {
      apps: [APP_ID],
    },
    // Harmless before the app version with the clip is out: iOS asks only once a clip claims this domain.
    appclips: {
      apps: [APP_CLIP_ID],
    },
  })
}

function buildAppleAppSiteAssociationHeaders() {
  return {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=3600',
  }
}

export const Route = createFileRoute('/.well-known/apple-app-site-association')({
  server: {
    handlers: {
      GET: async () =>
        new Response(buildAppleAppSiteAssociation(), {
          headers: buildAppleAppSiteAssociationHeaders(),
        }),
      HEAD: async () =>
        new Response(null, {
          headers: buildAppleAppSiteAssociationHeaders(),
        }),
    },
  },
})