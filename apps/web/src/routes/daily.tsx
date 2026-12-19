import { ClientOnly, createFileRoute } from '@tanstack/react-router'
import { DailyPuzzlePage } from '@/components/daily/DailyPuzzlePage'
import { type DailyPuzzleLinkEntry, isDailyPuzzleLinkEntry } from '@/components/daily/dailyPuzzleEntry'
import { m } from '@/paraglide/messages'
import { formatSeoTitle, resolveSeoLocale } from '@/utils/seo'

export const Route = createFileRoute('/daily')({
  // The app's links say where they are (`?from=home`); the page reports it with its view and drops it from the address
  validateSearch: (search: Record<string, unknown>): { from?: DailyPuzzleLinkEntry } =>
    isDailyPuzzleLinkEntry(search.from) ? { from: search.from } : {},
  head: ({ match, matches }) => {
    const locale = resolveSeoLocale([match, ...matches])
    const title = formatSeoTitle(m.daily_title({}, { locale }))
    const description = m.daily_description({ max: 8 }, { locale })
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
  // The board and streak live on this device.
  return (
    <ClientOnly fallback={null}>
      <DailyPuzzlePage />
    </ClientOnly>
  )
}