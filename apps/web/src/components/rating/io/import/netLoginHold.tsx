import { useEffect, useState, useSyncExternalStore } from 'react'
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
// Only the saved credentials' hold is stored; typed ones are held in the tab. New credentials are not held, and every
// hold ends by itself and is dropped when it has.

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

// Holds on credentials the player did not ask to remember live in this tab only: nothing derived from them is stored
let tabHolds: NetLoginHolds = {}
const tabListeners = new Set<() => void>()
const EMPTY_HOLDS: NetLoginHolds = {}

const setTabHolds = (next: NetLoginHolds) => {
  tabHolds = next
  tabListeners.forEach((listener) => listener())
}

const subscribeTabHolds = (listener: () => void) => {
  tabListeners.add(listener)
  return () => {
    tabListeners.delete(listener)
  }
}

const unexpired = (holds: NetLoginHolds, now: number): NetLoginHolds =>
  Object.fromEntries(Object.entries(holds).filter(([, until]) => now < until))

/** Drops the holds that have ended, from storage and from this tab */
export function pruneNetLoginHolds(now: number) {
  const stored = netLoginHolds.get()
  if (stored) {
    const kept = unexpired(stored, now)
    const count = Object.keys(kept).length
    if (count === 0) netLoginHolds.remove()
    else if (count !== Object.keys(stored).length) netLoginHolds.set(kept)
  }
  const keptInTab = unexpired(tabHolds, now)
  if (Object.keys(keptInTab).length !== Object.keys(tabHolds).length) setTabHolds(keptInTab)
}

/** Every hold that has not ended: the stored ones and this tab's */
function currentHolds(now: number): NetLoginHolds {
  pruneNetLoginHolds(now)
  return { ...netLoginHolds.get(), ...tabHolds }
}

/**
 * Holds these credentials after SEGA's lockout. Only the saved credentials' hold is stored (it outlives the tab, as
 * they do); credentials typed without "Remember credentials" are held in this tab only
 */
export function holdNetLogin(credentials: Credentials, now: number) {
  pruneNetLoginHolds(now)
  const fingerprint = credentialsFingerprint(credentials)
  const until = now + NET_LOGIN_RESTRICTED_HOLD_MS
  const saved = netCredentials.get()
  if (saved && credentialsFingerprint(saved) === fingerprint) {
    netLoginHolds.set({ ...netLoginHolds.get(), [fingerprint]: until })
  } else {
    setTabHolds({ ...tabHolds, [fingerprint]: until })
  }
}

/** @internal Forgets this tab's holds, as a new tab would */
export function resetTabNetLoginHoldsForTests() {
  setTabHolds({})
}

/** The end of the hold on the saved credentials now, or null */
export function savedNetLoginHoldUntil(now: number): number | null {
  return netLoginHoldUntil({ holds: currentHolds(now), credentials: netCredentials.get(), now })
}

/**
 * The end of the hold on these credentials while it lasts, else null. Null in the server render and hydration (the
 * stored record and the clock are the browser's); it ends by itself when the time comes, and its record goes with it.
 */
export function useNetLoginHold(credentials: Credentials | null): number | null {
  const [stored] = usePersisted(netLoginHolds)
  const inTab = useSyncExternalStore(
    subscribeTabHolds,
    () => tabHolds,
    () => EMPTY_HOLDS,
  )
  const [now, setNow] = useState<number | null>(null)
  const fingerprint = credentials ? credentialsFingerprint(credentials) : null

  useEffect(() => {
    const current = Date.now()
    pruneNetLoginHolds(current)
    setNow(current)
  }, [stored, inTab, fingerprint])

  const until = now === null ? null : netLoginHoldUntil({ holds: { ...stored, ...inTab }, credentials, now })

  useEffect(() => {
    if (until === null) return
    // At `until` the hold is over, even when the timer fires a little early
    const id = setTimeout(
      () => {
        const ended = Math.max(Date.now(), until)
        pruneNetLoginHolds(ended)
        setNow(ended)
      },
      Math.max(0, until - Date.now()),
    )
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
  const now = Date.now()
  const until = netLoginHoldUntil({ holds: currentHolds(now), credentials: authParams ?? netCredentials.get(), now })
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