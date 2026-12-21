import type { ImportJobDTO } from '@/lib/serverTypes'
import { ORPCError } from '@orpc/client'
import { type ImportWarning, normalizeKamaitachiPbs, type SongCatalog } from '@gekichumai/maimai-domain'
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
  isKamaitachiReconnectError,
  kamaitachiAccount,
  proberFailureOf,
  recordProberFailure,
  recordProberSuccess,
} from './proberAutoRefresh'

const kamaitachiProfileSchema = z.object({
  mode: z.enum(['oauth', 'public']).optional(),
  user: z.string().optional(),
})

export type KamaitachiProfile = z.infer<typeof kamaitachiProfileSchema>

export const storedKamaitachiProfile = persisted('kamaitachi-profile', kamaitachiProfileSchema, null)

/** Trims whitespace and validates a Kamaitachi username or user ID (1–64 non-whitespace chars without `/`). */
export function normalizeKamaitachiUserInput(raw: string): string | null {
  const user = raw.trim()
  if (user.length < 1 || user.length > 64 || user.includes('/') || /\s/.test(user)) {
    return null
  }
  return user
}

export function kamaitachiReasonOf(error: unknown): string | null {
  if (error instanceof ServerImportFailedError) return error.code
  if (error instanceof ORPCError) {
    const reason = (error.data as { reason?: unknown } | undefined)?.reason
    return typeof reason === 'string' ? reason : null
  }
  return null
}

export function isKamaitachiNotConfiguredError(error: unknown): boolean {
  return kamaitachiReasonOf(error) === 'not_configured'
}

export function kamaitachiErrorMessage(error: unknown, locale: Locale): string | null {
  const reason = kamaitachiReasonOf(error)
  switch (reason) {
    case 'not_configured':
      return m.ratingCalculator_io_import_kamaitachi_oauthNotConfigured({}, { locale })
    case 'not_connected':
    case 'connection_expired':
      return m.ratingCalculator_io_import_kamaitachi_reconnectRequired({}, { locale })
    case 'not_public':
      return m.ratingCalculator_io_import_kamaitachi_notPublic({}, { locale })
    case 'not_found':
      return m.ratingCalculator_io_import_kamaitachi_notFound({}, { locale })
    case 'invalid_handle':
      return m.ratingCalculator_io_import_kamaitachi_userRequired({}, { locale })
    case 'rate_limited':
      return m.ratingCalculator_io_import_kamaitachi_rateLimited({}, { locale })
    default:
      return null
  }
}

export type KamaitachiImportOutcome =
  | { path: 'server'; job: ImportJobDTO; count: number }
  | {
      path: 'local' | 'client-fallback'
      applied: boolean
      count: number
      warnings: ImportWarning[]
      plan?: ImportPlan
    }

export type KamaitachiImportOptions = {
  trigger: 'manual' | 'automatic'
  userId?: string | null
  idempotencyKey?: string
} & ({ mode: 'oauth' } | { mode: 'public'; user: string })

export async function importFromKamaitachi(
  loadCatalog: () => Promise<SongCatalog>,
  repository: WebScoreRepository,
  options: KamaitachiImportOptions,
): Promise<KamaitachiImportOutcome> {
  const { trigger, userId, idempotencyKey } = options
  const mode = trigger === 'automatic' ? 'merge' : 'replace'
  const analytics = createRatingImportTracker(repository.kind, 'kamaitachi', mode, trigger)
  const account = kamaitachiAccount(userId ?? null, {
    mode: options.mode,
    user: options.mode === 'public' ? options.user : undefined,
  })

  try {
    const path = importPath(repository)
    if (path === 'server') {
      const serverArgs =
        options.mode === 'oauth'
          ? {
              mode: 'oauth' as const,
              ...(trigger === 'automatic' ? { trigger: 'auto' as const, idempotencyKey } : {}),
            }
          : {
              mode: 'public' as const,
              user: options.user,
              ...(trigger === 'automatic' ? { trigger: 'auto' as const, idempotencyKey } : {}),
            }
      const job = await runServerImportToEnd(repository, 'kamaitachi', serverArgs)
      analytics.succeeded(job.counts.fetched, 0)
      if (account) recordProberSuccess('kamaitachi', account)
      return { path, job, count: job.counts.inserted + job.counts.improved }
    }

    const [catalog, payload] = await Promise.all([
      loadCatalog(),
      options.mode === 'oauth'
        ? apiClient.kamaitachi.start()
        : apiClient.kamaitachi.publicRecords({ user: options.user }),
    ])

    const importResult = normalizeKamaitachiPbs(catalog, {
      pbs: payload.pbs,
      charts: payload.charts,
      songs: payload.songs,
    })
    const entries = importResultToPlayEntries(importResult)

    for (const warning of importResult.warnings) {
      console.warn('[importFromKamaitachi]', warning.message, warning.row)
    }

    if (path === 'client-fallback') {
      await importFallbackEntries(
        repository,
        entries,
        'kamaitachi',
        trigger === 'automatic' ? { trigger: 'auto', idempotencyKey } : undefined,
      )
      analytics.succeeded(entries.length, importResult.warnings.length)
      if (account) recordProberSuccess('kamaitachi', account)
      return { path, applied: true, count: entries.length, warnings: importResult.warnings }
    }

    const { applied, plan } = await reviewAndApplyImport(
      repository,
      entries,
      { source: 'kamaitachi', mode },
      { trigger },
    )
    if (!applied) {
      analytics.failed('cancelled_by_user')
      if (trigger === 'automatic' && account) recordProberSuccess('kamaitachi', account)
      return { path, applied, count: entries.length, warnings: importResult.warnings, plan }
    }

    analytics.succeeded(entries.length, importResult.warnings.length)
    if (account) recordProberSuccess('kamaitachi', account)
    return { path, applied, count: entries.length, warnings: importResult.warnings, plan }
  } catch (error) {
    analytics.failed('provider_error')
    if (!isKamaitachiReconnectError(error)) {
      Sentry.captureException(error, { extra: { stage: 'kamaitachi-import', detail: formatErrorMessage(error) } })
    }
    const failure = proberFailureOf('kamaitachi', error)
    if (account && failure) recordProberFailure('kamaitachi', account, failure)
    throw error
  }
}