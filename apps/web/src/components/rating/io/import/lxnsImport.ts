import type { ImportJobDTO } from '@/lib/serverTypes'
import { type ImportWarning, normalizeLxnsScores, type SongCatalog } from '@gekichumai/maimai-domain'
import { createRatingImportTracker } from '@/lib/analytics'
import { apiClient } from '@/lib/orpc'
import * as Sentry from '@/lib/telemetry'
import { reviewAndApplyImport } from '@/models/scores/importReview'
import type { ImportPlan } from '@/models/scores/importPlan'
import type { WebScoreRepository } from '@/models/scores/ScoreRepository'
import { importFallbackEntries, importPath, runServerImportToEnd } from './cloudImport'
import { importResultToPlayEntries } from './importResultToPlayEntries'
import {
  isLxnsReconnectError,
  proberAccount,
  proberFailureOf,
  recordProberFailure,
  recordProberSuccess,
} from './proberAutoRefresh'

export type LxnsImportOutcome =
  /** A cloud save: the server's job */
  | { path: 'server'; job: ImportJobDTO }
  /** The browser received the scores; `applied` is false when the visitor cancelled the preview */
  | {
      path: 'local' | 'client-fallback'
      applied: boolean
      count: number
      warnings: ImportWarning[]
      /** The local save's preview: what the import changed */
      plan?: ImportPlan
    }

export interface LxnsImportOptions {
  /** `manual`: the visitor pressed import (replaces the save, always previewed). `automatic`: the refresh on open */
  trigger: 'manual' | 'automatic'
  /** The signed-in DXRating user, whose LXNS connection the server holds */
  userId: string | null
  /** A cloud save's automatic refresh: its key, one per save, interval and attempt (`autoProberImportKey`) */
  idempotencyKey?: string
}

/**
 * Imports the signed-in user's LXNS scores, through the connection the server keeps (the browser holds no LXNS
 * token). Emits the import events and tells the refresh policy how it went (`proberAutoRefresh`); throws what went
 * wrong. A manual import replaces the save as it always has; the automatic refresh merges.
 */
export async function importFromLxns(
  loadCatalog: () => Promise<SongCatalog>,
  repository: WebScoreRepository,
  { trigger, userId, idempotencyKey }: LxnsImportOptions,
): Promise<LxnsImportOutcome> {
  const mode = trigger === 'automatic' ? 'merge' : 'replace'
  const importStart = performance.now()
  const analytics = createRatingImportTracker(repository.kind, 'lxns', mode, trigger)
  const account = userId ? proberAccount('lxns', userId) : null
  try {
    const path = importPath(repository)
    if (path === 'server') {
      // A cloud save: the server fetches from LXNS and keeps the records verified; this page pulls them after. The
      // refresh is `auto`, which never brings back a chart the visitor deleted (§5.3)
      const job = await runServerImportToEnd(
        repository,
        'lxns',
        trigger === 'automatic' ? { trigger: 'auto', idempotencyKey } : {},
      )
      analytics.succeeded(job.counts.fetched, 0)
      if (account) recordProberSuccess('lxns', account)
      return { path, job }
    }

    const result = await apiClient.lxns.start()
    const importResult = normalizeLxnsScores(await loadCatalog(), result.scores)
    const entries = importResultToPlayEntries(importResult)
    for (const warning of importResult.warnings) {
      console.warn('[importFromLxns]', warning.message, warning.row)
    }

    let applied = true
    let plan: ImportPlan | undefined
    if (path === 'client-fallback') {
      // Server imports are off (§7.4): uploaded as client_reported, never verified
      await importFallbackEntries(
        repository,
        entries,
        'lxns',
        trigger === 'automatic' ? { trigger: 'auto', idempotencyKey } : undefined,
      )
    } else {
      // The local save: a manual import is previewed and confirmed; the refresh asks only when it would lower a
      // score. Either can be undone (meta#35)
      ;({ applied, plan } = await reviewAndApplyImport(repository, entries, { source: 'lxns', mode }, { trigger }))
      if (!applied) {
        analytics.failed('cancelled_by_user')
        // LXNS answered: a refresh the visitor turned down waits for the next interval, not the next page
        if (trigger === 'automatic' && account) recordProberSuccess('lxns', account)
        return { path, applied, count: entries.length, warnings: importResult.warnings, plan }
      }
    }
    analytics.succeeded(entries.length, importResult.warnings.length)
    if (account) recordProberSuccess('lxns', account)
    Sentry.metrics.distribution('lxns_import.duration', performance.now() - importStart, {
      unit: 'millisecond',
    })
    Sentry.metrics.distribution('lxns_import.entries', entries.length, { unit: 'none' })
    return { path, applied, count: entries.length, warnings: importResult.warnings, plan }
  } catch (error) {
    Sentry.metrics.count('lxns_import.failure', 1)
    analytics.failed(isLxnsReconnectError(error) ? 'reconnect_required' : 'provider_error')
    const failure = proberFailureOf('lxns', error)
    if (account && failure) recordProberFailure('lxns', account, failure)
    throw error
  }
}