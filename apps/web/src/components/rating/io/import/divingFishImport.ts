import type { ImportJobDTO } from '@/lib/serverTypes'
import { ORPCError } from '@orpc/client'
import {
  type DivingFishRow,
  type ImportWarning,
  normalizeDivingFishRows,
  type SongCatalog,
} from '@gekichumai/maimai-domain'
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
import type { ComboFlag, SyncFlag } from '../../RatingCalculatorAddEntryForm'
import { importFallbackEntries, importPath, runServerImportToEnd } from './cloudImport'
import { importResultToPlayEntries } from './importResultToPlayEntries'
import {
  DivingFishRequestError,
  divingFishAccount,
  isDivingFishReconnectError,
  proberFailureOf,
  recordProberFailure,
  recordProberSuccess,
} from './proberAutoRefresh'

const divingFishProfileSchema = z.object({
  mode: z.enum(['oauth', 'public']).optional(),
  username: z.string().optional(),
  qq: z.string().optional(),
})

export type DivingFishProfile = z.infer<typeof divingFishProfileSchema>

export function divingFishReasonOf(error: unknown): string | null {
  if (error instanceof ServerImportFailedError) return error.code
  if (error instanceof ORPCError) {
    const reason = (error.data as { reason?: unknown } | undefined)?.reason
    return typeof reason === 'string' ? reason : null
  }
  return null
}

export function isDivingFishOAuthNotConfiguredError(error: unknown): boolean {
  return divingFishReasonOf(error) === 'not_configured'
}

export function divingFishOAuthErrorMessage(error: unknown, locale: Locale): string | null {
  switch (divingFishReasonOf(error)) {
    case 'not_configured':
      return m.ratingCalculator_io_import_divingFish_oauthNotConfigured({}, { locale })
    case 'not_connected':
    case 'connection_expired':
      return m.ratingCalculator_io_import_divingFish_reconnectRequired({}, { locale })
    case 'rate_limited':
      return m.ratingCalculator_io_import_divingFish_rateLimited({}, { locale })
    default:
      return null
  }
}

/** The profile the import dialog keeps as it is typed: a Diving-Fish username or QQ number, never a password */
export const storedDivingFishProfile = persisted('diving-fish-profile', divingFishProfileSchema, null)

type DivingFishRequestBody = {
  b50: 1
  username?: string
  qq?: string
}

export interface DivingFishResponseBody {
  additional_rating: number
  charts: Charts
  nickname: string
  plate: null
  rating: number
  user_general_data: null
  username: string
}

export interface Charts {
  /** `dx` is actually b15... */
  dx: Chart[]
  sd: Chart[]
}

export interface Chart {
  achievements: number
  ds: number
  dxScore: number
  fc: ComboFlag
  fs: SyncFlag
  level: string
  level_index: number
  level_label: string
  ra: number
  rate: string
  song_id: number
  title: string
  type: string
}

export class MissingDivingFishProfileError extends Error {
  constructor() {
    super('No Diving Fish Profile')
    this.name = 'MissingDivingFishProfileError'
  }
}

export type DivingFishImportOutcome =
  /** A cloud save: the server's job */
  | { path: 'server'; job: ImportJobDTO }
  /** The browser fetched the B50; `applied` is false when the visitor cancelled the preview */
  | {
      path: 'local' | 'client-fallback'
      applied: boolean
      count: number
      warnings: ImportWarning[]
      /** The local save's preview: what the import changed */
      plan?: ImportPlan
    }

export interface DivingFishImportOptions {
  /** `manual`: the visitor pressed import (replaces the save, always previewed). `automatic`: the refresh on open */
  trigger: 'manual' | 'automatic'
  /** A cloud save's automatic refresh: its key, one per save, interval and attempt (`autoProberImportKey`) */
  idempotencyKey?: string
  /** Signed-in DXRating user ID (for Diving-Fish OAuth refresh fingerprinting). */
  userId?: string | null
}

/**
 * Imports Diving-Fish scores into the save: either full records via OAuth (`mode: 'oauth'`) or the public B50 via
 * username/QQ. Emits the import events and tells the refresh policy how it went (`proberAutoRefresh`).
 */
export async function importFromDivingFish(
  catalog: SongCatalog,
  profile: DivingFishProfile | null,
  repository: WebScoreRepository,
  { trigger, idempotencyKey, userId }: DivingFishImportOptions,
): Promise<DivingFishImportOutcome> {
  const mode = trigger === 'automatic' ? 'merge' : 'replace'
  const analytics = createRatingImportTracker(repository.kind, 'diving_fish', mode, trigger)
  const isOAuth = profile?.mode === 'oauth'
  const account = divingFishAccount(profile, userId)
  try {
    const query = isOAuth
      ? null
      : profile?.username
        ? { username: profile.username }
        : profile?.qq
          ? { qq: profile.qq }
          : null
    if (!isOAuth && !query) throw new MissingDivingFishProfileError()

    const path = importPath(repository)
    if (path === 'server') {
      const serverArgs = isOAuth
        ? {
            mode: 'oauth' as const,
            ...(trigger === 'automatic' ? { trigger: 'auto' as const, idempotencyKey } : {}),
          }
        : {
            ...query!,
            ...(trigger === 'automatic' ? { trigger: 'auto' as const, idempotencyKey } : {}),
          }
      const job = await runServerImportToEnd(repository, 'diving-fish', serverArgs)
      analytics.succeeded(job.counts.fetched, 0)
      if (account) recordProberSuccess('diving-fish', account)
      return { path, job }
    }

    let importResult: ReturnType<typeof normalizeDivingFishRows>
    if (isOAuth) {
      const data = await apiClient.divingFish.start()
      importResult = normalizeDivingFishRows(catalog, data.records as DivingFishRow[], {
        b50: data.charts
          ? {
              dx: data.charts.dx as DivingFishRow[],
              sd: data.charts.sd as DivingFishRow[],
            }
          : null,
      })
    } else {
      const body: DivingFishRequestBody = { b50: 1, ...query! }
      const response = await fetch('https://www.diving-fish.com/api/maimaidxprober/query/player', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      })

      if (!response.ok) {
        throw new DivingFishRequestError(response.status, await response.text())
      }

      const data = (await response.json()) as DivingFishResponseBody
      importResult = normalizeDivingFishRows(catalog, [
        ...data.charts.dx.map((row) => ({ ...row, bucket: 'b15' as const })),
        ...data.charts.sd.map((row) => ({ ...row, bucket: 'b35' as const })),
      ])
    }
    const entries = importResultToPlayEntries(importResult)
    for (const warning of importResult.warnings) {
      console.warn('[importFromDivingFish]', warning.message, warning.row)
    }

    if (path === 'client-fallback') {
      // Server imports are off (§7.4): uploaded as client_reported, never verified
      await importFallbackEntries(
        repository,
        entries,
        'diving-fish',
        trigger === 'automatic' ? { trigger: 'auto', idempotencyKey } : undefined,
      )
      analytics.succeeded(entries.length, importResult.warnings.length)
      if (account) recordProberSuccess('diving-fish', account)
      return { path, applied: true, count: entries.length, warnings: importResult.warnings }
    }

    // The local save: a manual import is previewed and confirmed; the refresh asks only when it would lower a score.
    // Either can be undone (meta#35)
    const { applied, plan } = await reviewAndApplyImport(
      repository,
      entries,
      { source: 'diving-fish', mode },
      { trigger },
    )
    if (!applied) {
      analytics.failed('cancelled_by_user')
      // Diving-Fish answered: a refresh the visitor turned down waits for the next interval, not the next page
      if (trigger === 'automatic' && account) recordProberSuccess('diving-fish', account)
      return { path, applied, count: entries.length, warnings: importResult.warnings, plan }
    }
    analytics.succeeded(entries.length, importResult.warnings.length)
    if (account) recordProberSuccess('diving-fish', account)
    return { path, applied, count: entries.length, warnings: importResult.warnings, plan }
  } catch (error) {
    analytics.failed(error instanceof MissingDivingFishProfileError ? 'missing_profile' : 'provider_error')
    if (isOAuth && !isDivingFishReconnectError(error)) {
      Sentry.captureException(error, {
        extra: { stage: 'diving-fish-oauth-import', detail: formatErrorMessage(error) },
      })
    }
    const failure = proberFailureOf('diving-fish', error)
    if (account && failure && !(error instanceof MissingDivingFishProfileError)) {
      recordProberFailure('diving-fish', account, failure)
    }
    throw error
  }
}