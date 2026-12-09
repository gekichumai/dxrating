import { createFileRoute } from '@tanstack/react-router'
import { KamaitachiOauthCallback } from '@/pages/KamaitachiOauthCallback'
import { buildPageTitleMeta } from '@/utils/pageTitleSeo'
import { resolveSeoLocale } from '@/utils/seo'

export const Route = createFileRoute('/io/import/kamaitachi/oauth_callback')({
  head: ({ match, matches }) => ({
    meta: buildPageTitleMeta(
      resolveSeoLocale([match, ...matches]),
      'rating-calculator:io.import.kamaitachi.callback.page-title',
    ),
  }),
  component: KamaitachiOauthCallback,
})