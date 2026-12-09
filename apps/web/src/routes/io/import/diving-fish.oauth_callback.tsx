import { createFileRoute } from '@tanstack/react-router'
import { DivingFishOauthCallback } from '@/pages/DivingFishOauthCallback'
import { buildPageTitleMeta } from '@/utils/pageTitleSeo'
import { resolveSeoLocale } from '@/utils/seo'

export const Route = createFileRoute('/io/import/diving-fish/oauth_callback')({
  head: ({ match, matches }) => ({
    meta: buildPageTitleMeta(
      resolveSeoLocale([match, ...matches]),
      'rating-calculator:io.import.diving-fish.callback.page-title',
    ),
  }),
  component: DivingFishOauthCallback,
})