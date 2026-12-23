import { useEffect, useState } from 'react'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { m } from '@/paraglide/messages'
import { getLocale, type Locale } from '@/paraglide/runtime'
import { formatLocalTime } from '@/utils/dateFormatting'
import { usePersisted } from '@/utils/persisted'
import { credentialsFingerprint, type NetSyncState } from './netAutoImportPolicy'
import { netImportProgress } from './netImportProgressStore'
import { netAutoImportFailures, netCredentials } from './netImportStorage'

// After SEGA's lockout (`LOGIN_RESTRICTED`) for the saved SEGA ID, no import signs in with those credentials for a fixed
// while, manual or automatic (gekichumai/meta#99). Every attempt is another login from DXRating's shared server IP, and
// a player who keeps pressing "Import" keeps the SEGA ID locked (one person made 11 attempts in a day). The hold is read
// from the failure record the automatic import already keeps (`netAutoImportFailures`): it holds the time and the
// fingerprint of the credentials SEGA refused, never the credentials. New credentials lift it, and so does the time.

/** How long the saved credentials wait after SEGA's lockout */
export const NET_LOGIN_RESTRICTED_HOLD_MS = 30 * 60 * 1000

interface Credentials {
  region: string
  username: string
  password: string
}

/** When imports with these credentials may sign in to SEGA again, or null when they may now */
export function netLoginHoldUntil({
  state,
  credentials,
  now,
}: {
  state: NetSyncState | null
  credentials: Credentials | null
  now: number
}): number | null {
  if (!state || !credentials || state.lastFailure !== 'loginRestricted') return null
  if (state.credentials !== credentialsFingerprint(credentials)) return null
  const until = state.lastFailureAt + NET_LOGIN_RESTRICTED_HOLD_MS
  return now < until ? until : null
}

/**
 * The end of the hold on these credentials while it lasts, else null. Null in the server render and hydration (the
 * stored record and the clock are the browser's); it ends by itself when the time comes.
 */
export function useNetLoginHold(credentials: Credentials | null): number | null {
  const [state] = usePersisted(netAutoImportFailures)
  const [now, setNow] = useState<number | null>(null)
  const fingerprint = credentials ? credentialsFingerprint(credentials) : null

  useEffect(() => {
    setNow(Date.now())
  }, [state, fingerprint])

  const until = now === null ? null : netLoginHoldUntil({ state, credentials, now })

  useEffect(() => {
    if (until === null) return
    // At `until` the hold is over, even when the timer fires a little early
    const id = setTimeout(() => setNow(Math.max(Date.now(), until)), Math.max(0, until - Date.now()))
    return () => clearTimeout(id)
  }, [until])

  return until
}

/** The line under the lockout copy: when importing works again, in the viewer's own time */
export function NetLoginHoldUntil({ until, locale }: { until: number; locale: Locale }) {
  return (
    <>{m.ratingCalculator_io_import_netRecords_loginHold_until({ time: formatLocalTime(until, locale) }, { locale })}</>
  )
}

/**
 * Stops an import that would sign in with credentials on hold, before any request: it shows the lockout copy with the
 * time and reports `rating_import_blocked`. Returns whether it stopped the import.
 */
export function stopImportOnNetLoginHold(authParams: Credentials | undefined): boolean {
  const until = netLoginHoldUntil({
    state: netAutoImportFailures.get(),
    credentials: authParams ?? netCredentials.get(),
    now: Date.now(),
  })
  if (until === null) return false
  captureAnalyticsEvent('rating_import_blocked', {
    source: 'maimai_net',
    reason: 'login_restricted_cooldown',
    trigger: authParams ? 'manual' : 'automatic',
  })
  // Called outside React (an import is a plain function); the toast shows in the locale the page has now
  const locale = getLocale()
  netImportProgress.finish(
    'error',
    <div className="flex min-w-0 max-w-[22rem] flex-col items-start gap-0.5">
      <div className="font-bold leading-snug">
        {m.ratingCalculator_io_import_netRecords_errors_loginRestricted({}, { locale })}
      </div>
      <div className="break-words text-left text-xs font-normal leading-relaxed text-secondary">
        {m.ratingCalculator_io_import_netRecords_loginHold_until({ time: formatLocalTime(until, locale) }, { locale })}
      </div>
    </div>,
  )
  return true
}