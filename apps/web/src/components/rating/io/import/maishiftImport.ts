import type { ImportJobDTO } from '@/lib/serverTypes'
import { ORPCError } from '@orpc/client'
import { type ImportWarning, normalizeMaishiftRecords, type SongCatalog } from '@gekichumai/maimai-domain'
import { z } from 'zod'
import { createRatingImportTracker } from '@/lib/analytics'
import { apiClient } from '@/lib/orpc'
import * as Sentry from '@/lib/telemetry'
import { ServerImportFailedError } from '@/models/scores/cloudImports'
import { reviewAndApplyImport } from '@/models/scores/importReview'
import type { ImportPlan } from '@/models/scores/importPlan'
import type { WebScoreRepository } from '@/models/scores/ScoreRepository'
import { m } from '@/paraglide/messages'
import type { Locale } from '@/paraglide/runtime'
import { formatErrorMessage } from '@/utils/formatErrorMessage'
import { persisted } from '@/utils/persisted'
import { importFallbackEntries, importPath, runServerImportToEnd } from './cloudImport'
import { importResultToPlayEntries } from './importResultToPlayEntries'
import {
  isMaishiftReconnectError,
  maishiftAccount,
  proberFailureOf,
  recordProberFailure,
  recordProberSuccess,
} from './proberAutoRefresh'

export type MaishiftRegion = 'jp' | 'intl'

/**
 * What the server's `not_configured` answers showed. A signed-out visitor can't read `maishift.status`, so the first
 * import try is the only way to learn that this server has no maishift key (DXRATING-BACKEND-3B). The import menu
 * keeps it, because closing the menu unmounts the maishift item.
 */
export type MaishiftNotConfigured = { server: boolean; oauth: boolean }

export const NOTHING_LEARNED: MaishiftNotConfigured = { server: false, oauth: false }

const maishiftProfileSchema = z.object({
  mode: z.enum(['oauth', 'handle']).optional(),
  handle: z.string().optional(),
  region: z.enum(['jp', 'intl']).default('jp'),
})

export type MaishiftProfile = z.infer<typeof maishiftProfileSchema>

export const storedMaishiftProfile = persisted('maishift-profile', maishiftProfileSchema, null)

/** Trims whitespace and strips a leading `@`; handles are 1–32 non-whitespace characters without `/`. */
export function normalizeMaishiftHandleInput(raw: string): string | null {
  let handle = raw.trim()
  if (handle.startsWith('@')) {
    handle = handle.slice(1).trim()
  }
  if (handle.length < 1 || handle.length > 32 || handle.includes('/') || /\s/.test(handle)) {
    return null
  }
  return handle
}

export function maishiftReasonOf(error: unknown): string | null {
  if (error instanceof ServerImportFailedError) return error.code
  if (error instanceof ORPCError) {
    const reason = (error.data as { reason?: unknown } | undefined)?.reason
    return typeof reason === 'string' ? reason : null
  }
  return null
}

export function isMaishiftNotConfiguredError(error: unknown): boolean {
  return maishiftReasonOf(error) === 'not_configured'
}

export function maishiftErrorMessage(error: unknown, locale: Locale): string | null {
  const reason = maishiftReasonOf(error)
  switch (reason) {
    case 'not_configured':
      return m.ratingCalculator_io_import_maishift_notConfigured({}, { locale })
    case 'connection_expired':
    case 'not_connected':
      return m.ratingCalculator_io_import_maishift_reconnectRequired({}, { locale })
    case 'not_public':
    case 'forbidden':
      return m.ratingCalculator_io_import_maishift_notPublic({}, { locale })
    case 'not_found':
      return m.ratingCalculator_io_import_maishift_notFound({}, { locale })
    case 'invalid_handle':
      return m.ratingCalculator_io_import_maishift_handleRequired({}, { locale })
    case 'rate_limited':
      return m.ratingCalculator_io_import_maishift_rateLimited({}, { locale })
    default:
      if (error instanceof ServerImportFailedError) return null
      return m.ratingCalculator_io_import_maishift_error({ error: String(formatErrorMessage(error)) }, { locale })
  }
}

export type MaishiftImportOutcome =
  | { path: 'server'; job: ImportJobDTO }
  | {
      path: 'local' | 'client-fallback'
      applied: boolean
      count: number
      warnings: ImportWarning[]
      plan?: ImportPlan
    }

export type MaishiftImportOptions = {
  trigger: 'manual' | 'automatic'
  userId: string | null
  region: MaishiftRegion
  idempotencyKey?: string
} & ({ mode: 'oauth'; handle?: never } | { mode: 'handle'; handle: string })

export async function importFromMaishift(
  loadCatalog: () => Promise<SongCatalog>,
  repository: WebScoreRepository,
  options: MaishiftImportOptions,
): Promise<MaishiftImportOutcome> {
  const { trigger, userId, region, idempotencyKey } = options
  const mode = trigger === 'automatic' ? 'merge' : 'replace'
  const importStart = performance.now()
  const analytics = createRatingImportTracker(repository.kind, 'maishift', mode, trigger)
  const account = maishiftAccount(userId, {
    mode: options.mode,
    ...(options.mode === 'handle' ? { handle: options.handle } : {}),
    region,
  })

  try {
    const path = importPath(repository)
    if (path === 'server') {
      const serverArgs =
        options.mode === 'oauth'
          ? {
              mode: 'oauth' as const,
              region,
              ...(trigger === 'automatic' ? { trigger: 'auto' as const, idempotencyKey } : {}),
            }
          : {
              mode: 'handle' as const,
              handle: options.handle,
              region,
              ...(trigger === 'automatic' ? { trigger: 'auto' as const, idempotencyKey } : {}),
            }
      const job = await runServerImportToEnd(repository, 'maishift', serverArgs)
      analytics.succeeded(job.counts.fetched, 0)
      if (account) recordProberSuccess('maishift', account)
      return { path, job }
    }

    const result =
      options.mode === 'oauth'
        ? await apiClient.maishift.start({ region })
        : await apiClient.maishift.publicRecords({ handle: options.handle, region })

    const importResult = normalizeMaishiftRecords(await loadCatalog(), result.records, result.best, result.songs)
    const entries = importResultToPlayEntries(importResult)
    for (const warning of importResult.warnings) {
      console.warn('[importFromMaishift]', warning.message, warning.row)
    }

    let applied = true
    let plan: ImportPlan | undefined
    if (path === 'client-fallback') {
      await importFallbackEntries(
        repository,
        entries,
        'maishift',
        trigger === 'automatic' ? { trigger: 'auto', idempotencyKey } : undefined,
      )
    } else {
      ;({ applied, plan } = await reviewAndApplyImport(repository, entries, { source: 'maishift', mode }, { trigger }))
      if (!applied) {
        analytics.failed('cancelled_by_user')
        if (trigger === 'automatic' && account) recordProberSuccess('maishift', account)
        return { path, applied, count: entries.length, warnings: importResult.warnings, plan }
      }
    }

    analytics.succeeded(entries.length, Math.round(performance.now() - importStart))
    if (account) recordProberSuccess('maishift', account)
    return { path, applied, count: entries.length, warnings: importResult.warnings, plan }
  } catch (error) {
    const failure = proberFailureOf('maishift', error)
    if (account && failure) recordProberFailure('maishift', account, failure)
    analytics.failed(
      isMaishiftReconnectError(error)
        ? 'reconnect_required'
        : isMaishiftNotConfiguredError(error)
          ? 'not_configured'
          : 'upstream_error',
    )
    if (!isMaishiftReconnectError(error) && !isMaishiftNotConfiguredError(error)) {
      Sentry.captureException(error)
    }
    throw error
  }
}