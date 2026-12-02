import type { JSX } from 'react'
import type { SupportedLocale } from '@/setup/locale'
import { buildAlternateLinks } from '@/utils/alternateLinks'
import { AGENT_DISCOVERY_RELATIONS } from '@/setup/agent-discovery'
import numericFont from '@/assets/fonts/nunito-numeric.woff2?url'

type RootHeadLocation = {
  /** The router's pathname, without the language prefix */
  pathname: string
  search?: Record<string, unknown>
  locale: SupportedLocale
}

type HeadLink = JSX.IntrinsicElements['link']

export const buildRootHeadLinks = ({ pathname, search, locale }: RootHeadLocation): HeadLink[] => [
  { rel: 'preconnect', href: 'https://shama.dxrating.net' },
  {
    rel: 'preload',
    as: 'font',
    type: 'font/woff2',
    href: 'https://shama.dxrating.net/fonts/Torus-Regular.woff2',
    crossOrigin: 'anonymous',
  },
  {
    rel: 'preload',
    as: 'font',
    type: 'font/woff2',
    href: 'https://shama.dxrating.net/fonts/Torus-SemiBold.woff2',
    crossOrigin: 'anonymous',
  },
  // The `num` digits (index.css). Same-origin, so no preconnect; preloading it keeps numbers from swapping after paint
  { rel: 'preload', as: 'font', type: 'font/woff2', href: numericFont, crossOrigin: 'anonymous' },
  {
    rel: 'preload',
    as: 'image',
    href: '/images/versions/magical/logo.webp',
    fetchPriority: 'high',
  },
  ...buildAlternateLinks({ pathname, search }, locale),
  ...AGENT_DISCOVERY_RELATIONS,
  { rel: 'preconnect', href: 'https://miruku.dxrating.net' },
  {
    rel: 'apple-touch-icon',
    sizes: '180x180',
    href: 'https://shama.dxrating.net/favicon/pack/v1/apple-touch-icon.png',
  },
  {
    rel: 'icon',
    type: 'image/png',
    sizes: '32x32',
    href: 'https://shama.dxrating.net/favicon/pack/v1/favicon-32x32.png',
  },
  {
    rel: 'icon',
    type: 'image/png',
    sizes: '16x16',
    href: 'https://shama.dxrating.net/favicon/pack/v1/favicon-16x16.png',
  },
  // Lets the site be installed to the Home Screen, where Safari keeps its storage (routes/manifest[.]webmanifest.ts)
  { rel: 'manifest', href: '/manifest.webmanifest' },
  {
    rel: 'mask-icon',
    href: 'https://shama.dxrating.net/favicon/pack/v1/safari-pinned-tab.svg',
    color: '#c8a8f9',
  },
  {
    rel: 'shortcut icon',
    href: 'https://shama.dxrating.net/favicon/pack/v1/favicon.ico',
  },
  {
    rel: 'search',
    type: 'application/opensearchdescription+xml',
    title: 'DXRating Search',
    href: 'https://dxrating.net/opensearch.xml',
  },
  {
    rel: 'preconnect',
    href: 'https://fonts.gstatic.com',
    crossOrigin: 'anonymous',
  },
]