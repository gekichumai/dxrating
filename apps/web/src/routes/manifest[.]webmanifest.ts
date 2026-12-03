import { createFileRoute } from '@tanstack/react-router'
import { VersionEnum } from '@gekichumai/dxdata'
import { VERSION_THEME } from '@/theme'

const ICON_PACK = 'https://shama.dxrating.net/favicon/pack/v1'

/**
 * The web app manifest (meta#99). With it the site can be added to the Home Screen or installed, and an installed site
 * keeps its storage: Safari deletes a site's local data, the scores a player imported among it, after 7 days without a
 * visit, but not for a Home Screen web app. The pages link it from the root head (utils/rootHeadLinks.ts).
 *
 * One manifest for every language: `start_url` is unprefixed, and the server redirects it to the visitor's language
 * (setup/locale-redirect.ts). `utm_source=pwa` tells launches from the installed app apart in analytics.
 */
export function buildWebAppManifest() {
  // The colours of the theme the pages fall back to (utils/useVersionTheme.tsx); each page's theme-color meta follows
  // the version the visitor picked once it loads
  const theme = VERSION_THEME[VersionEnum.MAGiCAL]

  return JSON.stringify({
    id: '/',
    name: 'DXRating',
    short_name: 'DXRating',
    start_url: '/rating?utm_source=pwa',
    scope: '/',
    display: 'standalone',
    theme_color: theme.accentColor,
    background_color: theme.canvasColor,
    icons: [
      { src: `${ICON_PACK}/web-app-manifest-192x192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${ICON_PACK}/web-app-manifest-512x512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      // Full-bleed, with the wordmark inside the 40% safe zone, so a launcher can crop it to any shape
      { src: '/images/app-icon/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/images/app-icon/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  })
}

export const Route = createFileRoute('/manifest.webmanifest')({
  server: {
    handlers: {
      GET: async () =>
        new Response(buildWebAppManifest(), {
          headers: {
            'Content-Type': 'application/manifest+json; charset=utf-8',
            'Cache-Control': 'public, max-age=86400',
          },
        }),
    },
  },
})