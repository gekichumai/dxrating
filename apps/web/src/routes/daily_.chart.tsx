import { ClientOnly, createFileRoute } from '@tanstack/react-router'
import { ChartPuzzlePage } from '@/components/daily/ChartPuzzlePage'
import { type DailyPuzzleLinkEntry, isDailyPuzzleLinkEntry } from '@/components/daily/dailyPuzzleEntry'
import { m } from '@/paraglide/messages'
import { formatSeoTitle, resolveSeoLocale } from '@/utils/seo'

export const Route = createFileRoute('/daily_/chart')({
  validateSearch: (search: Record<string, unknown>): { from?: DailyPuzzleLinkEntry } =>
    isDailyPuzzleLinkEntry(search.from) ? { from: search.from } : {},
  head: ({ match, matches }) => {
    const locale = resolveSeoLocale([match, ...matches])
    const title = formatSeoTitle(m.chartPuzzle_title({}, { locale }))
    const description = m.chartPuzzle_description({ max: 8 }, { locale })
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
  component: ChartPuzzleRouteComponent,
})

function ChartPuzzleRouteComponent() {
  return (
    <ClientOnly fallback={null}>
      <ChartPuzzlePage />
    </ClientOnly>
  )
}