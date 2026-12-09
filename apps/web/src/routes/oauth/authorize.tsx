import { createFileRoute } from '@tanstack/react-router'
import { OAuthConsentPage } from '@/pages/OAuthConsentPage'
import { buildPageTitleMeta } from '@/utils/pageTitleSeo'
import { resolveSeoLocale } from '@/utils/seo'

export const Route = createFileRoute('/oauth/authorize')({
  // Query parameters and user session are client-only; keep out of caches and search indexes.
  ssr: false,
  head: ({ match, matches }) => ({
    meta: [
      ...buildPageTitleMeta(resolveSeoLocale([match, ...matches]), 'auth:oauth-authorize.title'),
      { name: 'robots', content: 'noindex' },
    ],
  }),
  component: OAuthAuthorizeRoute,
})

function OAuthAuthorizeRoute() {
  return <OAuthConsentPage />
}