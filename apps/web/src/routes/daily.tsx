import { ClientOnly, createFileRoute } from '@tanstack/react-router'
import { DailyPuzzlePage } from '@/components/daily/DailyPuzzlePage'
import { m } from '@/paraglide/messages'
import { formatSeoTitle, resolveSeoLocale } from '@/utils/seo'

export const Route = createFileRoute('/daily')({
  head: ({ match, matches }) => {
    const locale = resolveSeoLocale([match, ...matches])
    const title = formatSeoTitle(m.daily_title({}, { locale }))
    const description = m.daily_description({ max: 8 }, { locale })
    // An experiment behind the `daily-song-puzzle` flag (gekichumai/meta#99): not indexed, not in the sitemap or the
    // HTML cache until it graduates
    return {
      meta: [
        { title },
        { name: 'description', content: description },
        { property: 'og:title', content: title },
        { property: 'og:description', content: description },
        { name: 'robots', content: 'noindex' },
      ],
    }
  },
  component: DailyRouteComponent,
})

function DailyRouteComponent() {
  // The flag, the board and the streak live in the browser, so the page renders after hydration
  return (
    <ClientOnly fallback={null}>
      <DailyPuzzlePage />
    </ClientOnly>
  )
}