import { type FC, useEffect, useRef, useSyncExternalStore } from 'react'
import toast, { useToasterStore } from 'react-hot-toast'
import IconMdiCellphoneArrowDown from '~icons/mdi/cellphone-arrow-down'
import { useLocale } from '@/i18n/LocaleProvider'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { useScoreRepository } from '@/models/scores/useScoreRepository'
import { m } from '@/paraglide/messages'
import {
  currentHomeScreenHintBrowser,
  homeScreenHintState,
  type IosBrowser,
  homeScreenHintOfferCount,
  subscribeToHomeScreenHintOffer,
} from '@/utils/homeScreenHint'
import { IOS_APP_STORE_URL } from '@/utils/iosApp'

export const HOME_SCREEN_HINT_TOAST_ID = 'home-screen-hint'

const HomeScreenHintMessage: FC<{ browser: IosBrowser }> = ({ browser }) => {
  const locale = useLocale()
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-semibold">{m.global_homeScreenHint_title({}, { locale })}</span>
      <span className="text-sm text-fg-2">
        {browser === 'safari'
          ? m.global_homeScreenHint_description_safari({}, { locale })
          : m.global_homeScreenHint_description_otherBrowser({}, { locale })}
      </span>
      <a
        href={IOS_APP_STORE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="w-fit text-sm font-medium text-accent-strong underline-offset-2 hover:underline focus-visible:underline"
      >
        {m.global_homeScreenHint_iosApp({}, { locale })}
      </a>
    </div>
  )
}

/**
 * After the first successful import into a local save in an iOS browser, a one-time note about Safari's 7-day limit
 * (meta#99). Safari and the other iOS browsers refuse `storage.persist()`, so Safari may clear the scores after 7 days
 * without a visit. A Home Screen web app has storage of its own that it keeps, but it starts empty, so the note says to
 * import there rather than promising the scores in this tab carry over; it links the iOS app as the other way. A cloud
 * save keeps the scores on the server, so its imports never show it. It stays until closed, and once shown never comes
 * back on this browser. Client only: the browser is read in an effect, so nothing of it is in the server render.
 */
export const HomeScreenHint: FC = () => {
  const offers = useSyncExternalStore(subscribeToHomeScreenHintOffer, homeScreenHintOfferCount, () => 0)
  const shownFor = useRef<IosBrowser | null>(null)
  // The save the import went to: read when each offer comes, so switching saves later shows nothing by itself, and an
  // import into a cloud save passes without using up the page's chance for a later local one
  const repository = useScoreRepository()
  const repositoryRef = useRef(repository)
  repositoryRef.current = repository

  useEffect(() => {
    if (offers === 0 || shownFor.current || repositoryRef.current.kind !== 'local') return
    const browser = currentHomeScreenHintBrowser()
    if (!browser) return
    shownFor.current = browser
    homeScreenHintState.set('shown')
    captureAnalyticsEvent('home_screen_hint_shown', { browser })
    toast(<HomeScreenHintMessage browser={browser} />, {
      id: HOME_SCREEN_HINT_TOAST_ID,
      icon: <IconMdiCellphoneArrowDown aria-hidden="true" className="h-4 w-4 shrink-0 self-start text-fg-2" />,
      duration: Number.POSITIVE_INFINITY,
    })
  }, [offers])

  // The toaster's close button is the only way the hint leaves the screen, since it has no timeout
  const { toasts } = useToasterStore()
  const visible = toasts.some((t) => t.id === HOME_SCREEN_HINT_TOAST_ID && t.visible)
  const wasVisible = useRef(false)
  useEffect(() => {
    const browser = shownFor.current
    if (wasVisible.current && !visible && browser) {
      homeScreenHintState.set('dismissed')
      captureAnalyticsEvent('home_screen_hint_dismissed', { browser })
    }
    wasVisible.current = visible
  }, [visible])

  return null
}