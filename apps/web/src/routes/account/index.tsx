import { createFileRoute, redirect } from '@tanstack/react-router'
import { localizePath, splitLocalePath } from '@/setup/locale'

// The web has no standalone account hub page yet; its subpages live under /account/*.
// Redirect bare /account links (shared or handed off from the iOS app) to /account/security,
// keeping the language prefix, query, and encoded hash.
export const Route = createFileRoute('/account/')({
  beforeLoad: ({ location }) => {
    const publicURL = new URL(location.publicHref ?? '/account', 'https://dxrating.net')
    const hash = publicURL.hash || (location.hash ? `#${encodeURI(location.hash.replace(/^#/, ''))}` : '')
    const { locale } = splitLocalePath(publicURL.pathname)
    throw redirect({
      href: `${localizePath('/account/security', locale)}${location.searchStr}${hash}`,
      statusCode: 302,
    })
  },
})