import { useCompleteSongCatalog } from '@/catalog/CatalogContext'
import { useRatingEntries } from '@/components/rating/useRatingEntries'
import { authClient } from '@/lib/auth-client'
import {
  captureAnalyticsEvent,
  identifyAnalyticsUser,
  registerAnalyticsContext,
  requestPersistentStorageAndReport,
  resetAnalyticsUser,
} from '@/lib/analytics'
import type { DXVersion, Region } from '@/models/context/AppContext'
import { useAppContext, useAppContextDXDataVersion } from '@/models/context/useAppContext'
import { type FC, memo, useEffect, useRef } from 'react'
import { useEffectOnce } from 'react-use'
import { useScoreRepository } from '../../models/scores/useScoreRepository'
import { useActiveSave } from '../../models/scores/ActiveSaveContext'
import { autoNetImportKey } from '../../models/scores/cloudImports'
import { useVersionTheme } from '../../utils/useVersionTheme'
import toast from 'react-hot-toast'
import IconMdiCached from '~icons/mdi/cached'
import { useQueryClient } from '@tanstack/react-query'
import { importFromNETRecords } from '../rating/io/import/importFromNETRecords'
import { credentialsFingerprint, decideNetAutoImport } from '../rating/io/import/netAutoImportPolicy'
import { showNetAutoImportPausedNotice } from '../rating/io/import/NetAutoImportPausedNotice'
import { savedNetLoginHoldUntil } from '../rating/io/import/netLoginHold'
import {
  netAutoImport,
  netAutoImportFailures,
  netCredentials,
  netImportLastSuccess,
} from '../rating/io/import/netImportStorage'
import { isMaimaiNetInMaintenance } from '../rating/io/import/useMaimaiNetStatus'
import { refreshProbersOnOpen } from '../rating/io/import/proberRefreshOnOpen'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { CatalogUnverifiedHint } from './CatalogUnverifiedHint'
import { HomeScreenHint } from './HomeScreenHint'
import { reportRejection } from '@/lib/rejections'

const SideEffectorThemeMeta: FC = () => {
  const versionTheme = useVersionTheme()
  useEffect(() => {
    console.info('[theme] Theme changed to', versionTheme)

    document.head.querySelector('link[rel="mask-icon"]')?.setAttribute('color', versionTheme.accentColor)
  }, [versionTheme])

  return null
}

const SideEffectorLocaleMeta: FC = () => {
  const locale = useLocale()
  useEffect(() => {
    console.info(`[i18n] Language detected as ${locale}`)
    document.documentElement.lang = locale
  }, [locale])

  return null
}

/**
 * A player who imported in a browser tab and then installed the app is asked to keep the storage when the app opens,
 * without importing again (utils/persistentStorage.ts decides whether it is due)
 */
const SideEffectorPersistentStorage: FC = () => {
  useEffectOnce(() => {
    requestPersistentStorageAndReport('launch')
  })

  return null
}

/** @internal Exported for tests */
export const SideEffectorAutoImportRating: FC = () => {
  const repository = useScoreRepository()
  const activeSave = useActiveSave()
  const locale = useLocale()
  const localeRef = useRef(locale)
  localeRef.current = locale
  const queryClient = useQueryClient()
  // An import resolves records against the catalog: run it once the complete catalog has loaded
  const catalog = useCompleteSongCatalog()
  // Into the save the visitor works on: wait until the choice of save is made. Once per catalog, as before
  const startedForRef = useRef<typeof catalog>(null)

  useEffect(() => {
    if (!catalog || !activeSave.decided || startedForRef.current === catalog) return
    startedForRef.current = catalog
    const stored = netAutoImport.get()
    if (stored === false) return
    const mode = stored === true ? 'replace' : stored

    // A cloud save imports on the server (design §8.3, §5.5): trigger `auto`, one key per save and 15 minutes, so
    // tabs and reloads in the same window attach to one job. With server imports off the browser fetches and
    // uploads the records as client_reported (§7.4, see `importFromNETRecords`)
    const cloud =
      repository.kind === 'cloud' && activeSave.saveId
        ? { trigger: 'auto' as const, idempotencyKey: autoNetImportKey(activeSave.saveId) }
        : undefined

    const saved = netCredentials.get()
    // Saved with the SEGA ID or password left empty (the dialog saves as the player types): the route would answer 400
    // without asking SEGA, so send nothing. A SEGA ID of spaces only passes the route but SEGA rejects it, a login that
    // counts toward a lockout, so it is skipped too. No saved credentials at all still reach the import, which says so
    if (saved && (saved.username.trim() === '' || saved.password === '')) {
      captureAnalyticsEvent('auto_import_skipped', {
        source: 'maimai_net',
        reason: 'missing_credentials',
        region: saved.region,
      })
      return
    }
    const retry = () => {
      importFromNETRecords(catalog, repository, mode, undefined, netCredentials.get() ?? undefined).catch(
        reportRejection,
      )
    }
    // SEGA locked the saved credentials out a moment ago: no login before the hold ends (netLoginHold). The notice's
    // "Retry now" stays disabled until then
    if (saved && savedNetLoginHoldUntil(Date.now()) !== null) {
      captureAnalyticsEvent('auto_import_skipped', {
        source: 'maimai_net',
        reason: 'login_restricted_cooldown',
        region: saved.region,
      })
      showNetAutoImportPausedNotice({ failure: 'loginRestricted', locale: localeRef.current, onRetry: retry })
      return
    }

    // When the last import failed, the policy paces the next one or waits for the player (meta#99)
    const failures = netAutoImportFailures.get()
    const decision = decideNetAutoImport({
      state: failures,
      lastSuccess: netImportLastSuccess.get(),
      credentials: saved ? credentialsFingerprint(saved) : null,
      now: Date.now(),
    })
    if (!decision.run) {
      captureAnalyticsEvent('auto_import_skipped', {
        source: 'maimai_net',
        reason: decision.reason,
        region: saved?.region,
        ...(decision.reason === 'cooldown' || !failures
          ? {}
          : { last_failure: failures.lastFailure, consecutive_failures: failures.consecutiveFailures }),
      })
      if (decision.reason === 'cooldown') {
        const minutes = Math.round(decision.elapsedMs / 60_000)
        toast(
          <div className="flex flex-col">
            <span className="font-bold">{m.ratingCalculator_io_import_netRecords_cached_title({})}</span>
            <span className="text-sm text-zinc-500">
              {m.ratingCalculator_io_import_netRecords_cached_description({ minutes: minutes || '<1' })}
            </span>
          </div>,
          {
            id: 'net-import-cached',
            icon: <IconMdiCached className="h-4 w-4 text-zinc-400 shrink-0" />,
            duration: 6000,
          },
        )
      } else if (decision.reason === 'paused' && saved) {
        // Retrying is the player's own import with the saved credentials: previewed, and a success lifts the pause.
        // The notice stays up while the player fixes the password under "Import from maimai NET" (saved as they type),
        // so the retry reads the credentials when pressed, never the ones SEGA already rejected at page load
        showNetAutoImportPausedNotice({
          failure: decision.failure,
          locale: localeRef.current,
          onRetry: retry,
        })
      }
      // A backoff stays quiet: it clears up by itself and only moves the next attempt
      return
    }

    ;(async () => {
      // Never send the password while SEGA is down: ask the backend's cached status first (no SEGA login)
      if (saved && (await isMaimaiNetInMaintenance(queryClient, saved.region))) {
        captureAnalyticsEvent('auto_import_skipped', {
          source: 'maimai_net',
          reason: 'maintenance',
          region: saved.region,
        })
        return
      }
      await importFromNETRecords(catalog, repository, mode, undefined, undefined, cloud)
    })().catch(reportRejection)
  }, [catalog, activeSave.decided, activeSave.saveId, repository, queryClient])

  return null
}

/**
 * The refresh on page open of the CN probers the visitor has imported from (Diving-Fish, LXNS; meta#99): at most every
 * 6 hours per source, paced and paused like the maimai NET import. Once per catalog, into the save chosen
 * @internal Exported for tests
 */
export const SideEffectorRefreshProbers: FC = () => {
  const repository = useScoreRepository()
  const activeSave = useActiveSave()
  const locale = useLocale()
  const localeRef = useRef(locale)
  localeRef.current = locale
  const catalog = useCompleteSongCatalog()
  const startedForRef = useRef<typeof catalog>(null)

  useEffect(() => {
    if (!catalog || !activeSave.decided || startedForRef.current === catalog) return
    startedForRef.current = catalog
    refreshProbersOnOpen({
      catalog,
      repository,
      saveId: activeSave.saveId,
      userId: activeSave.userId ?? null,
      locale: localeRef.current,
    }).catch(reportRejection)
  }, [catalog, activeSave.decided, activeSave.saveId, activeSave.userId, repository])

  return null
}

const SideEffectorAnalyticsContext: FC<{
  userId?: string
  version: DXVersion
  region: Region
  language: string
  rating: number
  entryCount: number
}> = ({ userId, version, region, language, rating, entryCount }) => {
  useEffectOnce(() => {
    if (userId) {
      identifyAnalyticsUser(userId)
    } else {
      resetAnalyticsUser()
    }

    registerAnalyticsContext({
      app_surface: 'web',
      game_version: version,
      region,
      language,
      calculated_rating: Number.isFinite(rating) ? rating : 0,
      rating_entry_count: entryCount,
    })
  })

  return null
}

const SideEffectorAnalytics: FC = () => {
  const { data, isPending } = authClient.useSession()
  const { version, region } = useAppContext()
  const locale = useLocale()
  const { isLoading: entriesLoading, statistics, allEntries } = useRatingEntries()

  const properties = {
    userId: data?.user.id,
    version,
    region,
    language: locale,
    rating: statistics.b50Sum,
    entryCount: allEntries.length,
  }

  // Register the rating once the entries are resolved, not the empty lists of the catalog's loading
  if (isPending || entriesLoading) return null

  return (
    <SideEffectorAnalyticsContext
      key={JSON.stringify(properties)}
      userId={properties.userId}
      version={properties.version}
      region={properties.region}
      language={properties.language}
      rating={properties.rating}
      entryCount={properties.entryCount}
    />
  )
}

export const SideEffector: FC = memo(() => {
  return (
    <>
      <SideEffectorThemeMeta />
      <SideEffectorLocaleMeta />
      <SideEffectorPersistentStorage />
      <SideEffectorAutoImportRating />
      <SideEffectorRefreshProbers />
      <SideEffectorAnalytics />
      <CatalogUnverifiedHint />
      <HomeScreenHint />
    </>
  )
})