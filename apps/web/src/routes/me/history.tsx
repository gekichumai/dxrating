import { CircularProgress } from '@mui/material'
import { ClientOnly, createFileRoute } from '@tanstack/react-router'
import { PlayHistoryPage } from '@/pages/PlayHistoryPage'
import { buildPlayHistorySeo, resolveSeoLocale } from '@/utils/seo'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'

// Per-user page: noindex, kept out of the sitemap and the HTML edge cache; playlogs render client-side only
export const Route = createFileRoute('/me/history')({
  ssr: true,
  head: ({ match, matches }) => buildPlayHistorySeo(resolveSeoLocale([match, ...matches])),
  component: HistoryRouteComponent,
})

function HistoryRouteComponent() {
  const locale = useLocale()
  return (
    <ClientOnly
      fallback={
        <div className="flex items-center justify-center w-full min-h-60vh">
          <CircularProgress size="2rem" disableShrink aria-label={m.history_loading({}, { locale })} />
        </div>
      }
    >
      <PlayHistoryPage />
    </ClientOnly>
  )
}