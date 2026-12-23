import { useEffect, useState } from 'react'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { m } from '@/paraglide/messages'
import { getLocale, type Locale } from '@/paraglide/runtime'
import { formatLocalTime } from '@/utils/dateFormatting'
import { usePersisted } from '@/utils/persisted'
import { credentialsFingerprint } from './netAutoImportPolicy'
import { netImportProgress } from './netImportProgressStore'
import { type NetLoginHolds, netCredentials, netLoginHolds } from './netImportStorage'

// After SEGA's lockout (`LOGIN_RESTRICTED`), no import signs in with the same credentials for a fixed while, manual or
// automatic (gekichumai/meta#99). Every attempt is another login from DXRating's shared server IP, and a player who
// keeps pressing "Import" keeps the SEGA ID locked (one person made 11 attempts in a day). Each hold is kept by the
// fingerprint of the refused credentials (`credentialsFingerprint`), never the credentials, in its own record: an
// import with another SEGA ID meanwhile, which rewrites or clears the automatic import's failure record, leaves it be.
// New credentials are not held, and every hold ends by itself.

/** How long credentials wait after SEGA's lockout */
export const NET_LOGIN_RESTRICTED_HOLD_MS = 30 * 60 * 1000

interface Credentials {
  region: string
  username: string
  password: string
}

/** When imports with these credentials may sign in to SEGA again, or null when they may now */
export function netLoginHoldUntil({
  holds,
  credentials,
  now,
}: {
  holds: NetLoginHolds | null
  credentials: Credentials | null
  now: number
}): number | null {
  if (!holds || !credentials) return null
  const fingerprint = credentialsFingerprint(credentials)
  const until = Object.hasOwn(holds, fingerprint) ? holds[fingerprint]! : null
  return until !== null && now < until ? until : null
}

/** Holds these credentials after SEGA's lockout; holds that have ended are dropped */
export function holdNetLogin(credentials: Credentials, now: number) {
  const kept = Object.entries(netLoginHolds.get() ?? {}).filter(([, until]) => now < until)
  netLoginHolds.set({
    ...Object.fromEntries(kept),
    [credentialsFingerprint(credentials)]: now + NET_LOGIN_RESTRICTED_HOLD_MS,
  })
}

/** The end of the hold on the saved credentials now, or null */
export function savedNetLoginHoldUntil(now: number): number | null {
  return netLoginHoldUntil({ holds: netLoginHolds.get(), credentials: netCredentials.get(), now })
}

/**
 * The end of the hold on these credentials while it lasts, else null. Null in the server render and hydration (the
 * stored record and the clock are the browser's); it ends by itself when the time comes.
 */
export function useNetLoginHold(credentials: Credentials | null): number | null {
  const [holds] = usePersisted(netLoginHolds)
  const [now, setNow] = useState<number | null>(null)
  const fingerprint = credentials ? credentialsFingerprint(credentials) : null

  useEffect(() => {
    setNow(Date.now())
  }, [holds, fingerprint])

  const until = now === null ? null : netLoginHoldUntil({ holds, credentials, now })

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
 * time and reports `rating_import_blocked`. Returns whether it stopped the import. The buttons are disabled and the
 * automatic import skips during a hold (`auto_import_skipped`, `login_restricted_cooldown`), so this counts only the
 * calls that got past them: another tab, or a retry pressed as the hold began.
 */
export function stopImportOnNetLoginHold(authParams: Credentials | undefined): boolean {
  const until = netLoginHoldUntil({
    holds: netLoginHolds.get(),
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