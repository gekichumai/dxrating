import { createFileRoute, redirect } from '@tanstack/react-router'
import { localizePath, splitLocalePath } from '@/setup/locale'

// The web has no standalone account hub page yet; its subpages live under /account/*.
// Redirect bare /account links (shared or handed off from the iOS app) to /account/security,
// keeping the language prefix, query, and hash.
export const Route = createFileRoute('/account/')({
  beforeLoad: ({ location }) => {
    const hash = location.hash ? `#${location.hash.replace(/^#/, '')}` : ''
    const { locale } = splitLocalePath(new URL(location.publicHref ?? '/account', 'https://dxrating.net').pathname)
    throw redirect({
      href: `${localizePath('/account/security', locale)}${location.searchStr}${hash}`,
      statusCode: 302,
    })
  },
})