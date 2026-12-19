import { createFileRoute } from '@tanstack/react-router'
import { MaishiftOauthCallback } from '@/pages/MaishiftOauthCallback'
import { buildPageTitleMeta } from '@/utils/pageTitleSeo'
import { resolveSeoLocale } from '@/utils/seo'

export const Route = createFileRoute('/io/import/maishift/oauth_callback')({
  head: ({ match, matches }) => ({
    meta: buildPageTitleMeta(
      resolveSeoLocale([match, ...matches]),
      'rating-calculator:io.import.maishift.callback.page-title',
    ),
  }),
  component: MaishiftOauthCallback,
})