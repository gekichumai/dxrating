import type { SongCatalog } from '@gekichumai/maimai-domain'
import toast from 'react-hot-toast'
import { captureAnalyticsEvent, type RatingImportSource } from '@/lib/analytics'
import { reportRejection } from '@/lib/rejections'
import type { WebScoreRepository } from '@/models/scores/ScoreRepository'
import { m } from '@/paraglide/messages'
import type { Locale } from '@/paraglide/runtime'
import { IMPORT_COUNT_MESSAGES } from './cloudImport'
import { type DivingFishImportOutcome, importFromDivingFish, storedDivingFishProfile } from './divingFishImport'
import { importSourceLabel } from './importSourceLabel'
import { importFromLxns, type LxnsImportOutcome } from './lxnsImport'
import { importFromMaishift, type MaishiftImportOutcome, storedMaishiftProfile } from './maishiftImport'
import { importFromKamaitachi, type KamaitachiImportOutcome, storedKamaitachiProfile } from './kamaitachiImport'
import {
  autoProberImportKey,
  decideProberRefresh,
  divingFishAccount,
  kamaitachiAccount,
  maishiftAccount,
  proberAccount,
  proberFailureOf,
  type ProberRefreshDecision,
  proberRefreshAttempt,
  type ProberSource,
  proberRefreshStates,
} from './proberAutoRefresh'

export interface ProberRefreshContext {
  catalog: SongCatalog
  repository: WebScoreRepository
  /** The cloud save's ID, for the server import's key; `null` for the local save */
  saveId: string | null
  /** The signed-in DXRating user; OAuth sources refresh only for them */
  userId: string | null
  locale: Locale
  now?: number
}

type RefreshOutcome = DivingFishImportOutcome | LxnsImportOutcome | MaishiftImportOutcome | KamaitachiImportOutcome

const TOAST_DURATION = 6000

const ANALYTICS_SOURCE: Record<ProberSource, RatingImportSource> = {
  'diving-fish': 'diving_fish',
  lxns: 'lxns',
  maishift: 'maishift',
  kamaitachi: 'kamaitachi',
}

/** Whether this visit may refresh the source; reports a skip the policy chose (not a cooldown, the common case) */
function mayRefresh(source: ProberSource, decision: ProberRefreshDecision): boolean {
  if (decision.run) return true
  if (decision.reason === 'paused' || decision.reason === 'backoff') {
    const failures = proberRefreshStates[source].get()?.failures
    captureAnalyticsEvent('auto_import_skipped', {
      source: ANALYTICS_SOURCE[source],
      reason: decision.reason,
      ...(failures ? { last_failure: failures.lastFailure, consecutive_failures: failures.consecutiveFailures } : {}),
    })
  }
  return false
}

/** "Imported from Diving-Fish: 3 new · 2 improved", or `null` when the refresh changed nothing */
function changedSummary(source: ProberSource, outcome: RefreshOutcome, locale: Locale): string | null {
  // What the save gained; a fallback upload (§7.4) does not say, so it stays quiet
  const { added, improved } =
    outcome.path === 'server'
      ? { added: outcome.job.counts.inserted, improved: outcome.job.counts.improved }
      : (outcome.plan?.counts ?? { added: 0, improved: 0 })
  const parts: string[] = []
  if (added > 0) parts.push(IMPORT_COUNT_MESSAGES.inserted({ count: added }, { locale }))
  if (improved > 0) parts.push(IMPORT_COUNT_MESSAGES.improved({ count: improved }, { locale }))
  if (!parts.length) return null
  return m.ratingCalculator_cloudSave_import_success(
    { source: importSourceLabel(locale, source), summary: parts.join(' · ') },
    { locale },
  )
}

/** After a failure that paused the refresh: the message the visitor's own import would show, once */
function pausedMessage(source: ProberSource, locale: Locale): string {
  if (source === 'lxns') {
    return m.ratingCalculator_io_import_lxns_reconnectRequired({}, { locale })
  }
  if (source === 'maishift') {
    return storedMaishiftProfile.get()?.mode === 'oauth'
      ? m.ratingCalculator_io_import_maishift_reconnectRequired({}, { locale })
      : m.ratingCalculator_io_import_maishift_notPublic({}, { locale })
  }
  if (source === 'kamaitachi') {
    return storedKamaitachiProfile.get()?.mode === 'oauth'
      ? m.ratingCalculator_io_import_kamaitachi_reconnectRequired({}, { locale })
      : m.ratingCalculator_io_import_kamaitachi_notPublic({}, { locale })
  }
  if (storedDivingFishProfile.get()?.mode === 'oauth') {
    return m.ratingCalculator_io_import_divingFish_reconnectRequired({}, { locale })
  }
  return m.ratingCalculator_io_import_divingFish_error({ error: '' }, { locale }).trim()
}

async function refreshSource(
  source: ProberSource,
  account: string | null,
  run: () => Promise<RefreshOutcome>,
  { locale, now = Date.now() }: ProberRefreshContext,
) {
  const decision = decideProberRefresh({ state: proberRefreshStates[source].get(), account, now })
  if (!mayRefresh(source, decision)) return
  try {
    const outcome = await run()
    if (outcome.path !== 'server' && !outcome.applied) return
    // Quiet unless the save changed: a refresh that found nothing new is not news
    const summary = changedSummary(source, outcome, locale)
    // Unprompted, so it stays long enough to be read (the NET import's cached notice does the same)
    if (summary) toast.success(summary, { id: `prober-refresh-${source}`, duration: TOAST_DURATION })
  } catch (error) {
    // The import told the policy already. A failure that paused the refresh says so once; a backoff stays quiet
    if (proberFailureOf(source, error) === 'invalidCredentials') {
      toast.error(pausedMessage(source, locale), { id: `prober-refresh-${source}`, duration: TOAST_DURATION })
    } else {
      console.warn(`[proberRefreshOnOpen] ${source} refresh failed`, error)
    }
  }
}

/**
 * The refresh on page open of the CN probers a visitor has imported from (`proberAutoRefresh`): Diving-Fish, then
 * LXNS, one after the other so their previews never race. Events are tagged `trigger: 'automatic'`.
 */
export async function refreshProbersOnOpen(context: ProberRefreshContext) {
  const { catalog, repository, saveId, userId } = context
  const now = context.now ?? Date.now()
  const cloud = repository.kind === 'cloud' && saveId

  const profile = storedDivingFishProfile.get()
  await refreshSource(
    'diving-fish',
    divingFishAccount(profile, userId),
    () =>
      importFromDivingFish(catalog, profile, repository, {
        trigger: 'automatic',
        userId,
        idempotencyKey: cloud
          ? autoProberImportKey('diving-fish', saveId, proberRefreshAttempt('diving-fish'), now)
          : undefined,
      }),
    { ...context, now },
  ).catch(reportRejection)

  await refreshSource(
    'lxns',
    userId ? proberAccount('lxns', userId) : null,
    () =>
      importFromLxns(async () => catalog, repository, {
        trigger: 'automatic',
        userId,
        idempotencyKey: cloud ? autoProberImportKey('lxns', saveId, proberRefreshAttempt('lxns'), now) : undefined,
      }),
    { ...context, now },
  ).catch(reportRejection)

  const maishiftProfile = storedMaishiftProfile.get()
  const maishiftRegion = maishiftProfile?.region === 'intl' ? 'intl' : 'jp'
  const maishiftMode = maishiftProfile?.mode ?? (maishiftProfile?.handle?.trim() ? 'handle' : 'oauth')
  await refreshSource(
    'maishift',
    maishiftAccount(userId, maishiftProfile),
    () =>
      importFromMaishift(async () => catalog, repository, {
        trigger: 'automatic',
        userId,
        region: maishiftRegion,
        ...(maishiftMode === 'oauth'
          ? { mode: 'oauth' }
          : { mode: 'handle', handle: maishiftProfile?.handle?.trim() ?? '' }),
        idempotencyKey: cloud
          ? autoProberImportKey('maishift', saveId, proberRefreshAttempt('maishift'), now)
          : undefined,
      }),
    { ...context, now },
  ).catch(reportRejection)

  const kamaitachiProfile = storedKamaitachiProfile.get()
  const kamaitachiMode = kamaitachiProfile?.mode ?? (kamaitachiProfile?.user?.trim() ? 'public' : 'oauth')
  await refreshSource(
    'kamaitachi',
    kamaitachiAccount(userId, kamaitachiProfile),
    () =>
      importFromKamaitachi(async () => catalog, repository, {
        trigger: 'automatic',
        userId,
        ...(kamaitachiMode === 'oauth'
          ? { mode: 'oauth' }
          : { mode: 'public', user: kamaitachiProfile?.user?.trim() ?? '' }),
        idempotencyKey: cloud
          ? autoProberImportKey('kamaitachi', saveId, proberRefreshAttempt('kamaitachi'), now)
          : undefined,
      }),
    { ...context, now },
  ).catch(reportRejection)
}