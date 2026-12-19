import {
  APP_UPDATE_DEFAULT_STORE_URLS,
  announcementLocales,
  compareAppVersions,
  isAppVersion,
  isSupportedLocale,
  type AppUpdatePlatform,
  type AppUpdatePolicy,
} from '@gekichumai/api-contract'
import { eq } from 'drizzle-orm'
import { Data, Effect } from 'effect'
import { Database } from '../db/index'
import { appUpdatePolicies } from '../db/schema'
import { reportFailure } from '../lib/functions/sentry'

/**
 * The edge Cache-Tag of `GET /api/v1/app-update/{platform}`. The operator CLI purges it after each write, and this
 * backend purges it at deploy (EDGE_CACHE_TAGS). There is no in-process cache: the read is one primary-key lookup.
 */
export const APP_UPDATE_CACHE_TAG = 'app-update'

export type AppUpdatePolicyRow = typeof appUpdatePolicies.$inferSelect

/** A stored policy that breaks a write rule; reported, and served as the safe default */
export class InvalidAppUpdatePolicy extends Data.TaggedError('InvalidAppUpdatePolicy')<{
  readonly platform: AppUpdatePlatform
  readonly problems: readonly string[]
  readonly message: string
}> {}

/** Nothing announced, nothing forced: the answer without a stored policy, and for a stored one that breaks a rule */
export const safeDefaultAppUpdatePolicy = (platform: AppUpdatePlatform): AppUpdatePolicy => ({
  platform,
  latestVersion: null,
  minimumVersion: null,
  storeUrl: APP_UPDATE_DEFAULT_STORE_URLS[platform],
  summary: {},
  changelogMarkdown: {},
  locales: announcementLocales(),
  updatedAt: null,
})

const isHttpsUrl = (value: string) => {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/** Keeps the languages of the shared list; reports values that are not text */
const localizedText = (column: string, value: unknown, problems: string[]): Record<string, string> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    problems.push(`${column} is not an object`)
    return {}
  }
  const text: Record<string, string> = {}
  for (const [locale, entry] of Object.entries(value)) {
    if (typeof entry !== 'string') {
      problems.push(`${column}.${locale} is not text`)
      continue
    }
    if (isSupportedLocale(locale) && entry.trim() !== '') text[locale] = entry
  }
  return text
}

/**
 * The public answer for a stored row, checked again against every write rule: versions are `major.minor.patch`, a
 * minimum needs a latest and is never above it, and the store URL is https. A row that breaks one (an edit by hand,
 * a bug in a writer) is served as the safe default, with the problems for the report: a bad value must never force
 * an update or fail the request.
 */
export const toPublicAppUpdatePolicy = (
  platform: AppUpdatePlatform,
  row: AppUpdatePolicyRow | undefined,
): { readonly policy: AppUpdatePolicy; readonly problems: readonly string[] } => {
  if (!row) return { policy: safeDefaultAppUpdatePolicy(platform), problems: [] }
  const problems: string[] = []
  const latest = row.latest_version
  const minimum = row.minimum_version
  if (latest !== null && !isAppVersion(latest))
    problems.push(`latest_version ${JSON.stringify(latest)} is not a version`)
  if (minimum !== null && !isAppVersion(minimum)) {
    problems.push(`minimum_version ${JSON.stringify(minimum)} is not a version`)
  }
  if (minimum !== null && latest === null) problems.push('minimum_version is set without latest_version')
  if (minimum !== null && latest !== null && isAppVersion(minimum) && isAppVersion(latest)) {
    if (compareAppVersions(minimum, latest) > 0)
      problems.push(`minimum_version ${minimum} is above latest_version ${latest}`)
  }
  if (row.store_url !== null && !isHttpsUrl(row.store_url)) problems.push('store_url is not an https URL')
  const summary = localizedText('summary', row.summary, problems)
  const changelogMarkdown = localizedText('changelog_markdown', row.changelog_markdown, problems)
  if (problems.length > 0) return { policy: safeDefaultAppUpdatePolicy(platform), problems }
  return {
    policy: {
      platform,
      latestVersion: latest,
      minimumVersion: minimum,
      storeUrl: row.store_url ?? APP_UPDATE_DEFAULT_STORE_URLS[platform],
      summary,
      changelogMarkdown,
      locales: announcementLocales(),
      updatedAt: row.updated_at.toISOString(),
    },
    problems,
  }
}

/** The platform's policy. A stored policy that breaks a rule answers the safe default and is reported to Sentry. */
export const getAppUpdatePolicy = Effect.fn('AppUpdate.get')(function* (platform: AppUpdatePlatform) {
  const database = yield* Database
  const rows = yield* database.query('AppUpdate.get', (db) =>
    db.select().from(appUpdatePolicies).where(eq(appUpdatePolicies.platform, platform)).limit(1),
  )
  const { policy, problems } = toPublicAppUpdatePolicy(platform, rows[0])
  if (problems.length > 0) {
    yield* Effect.logWarning('Stored app update policy is invalid; serving the safe default', { platform, problems })
    yield* Effect.sync(() =>
      reportFailure(
        new InvalidAppUpdatePolicy({
          platform,
          problems,
          message: `App update policy for ${platform} is invalid; serving the safe default: ${problems.join('; ')}`,
        }),
        {
          level: 'warning',
          tags: { component: 'app-update', platform },
        },
      ),
    )
  }
  return policy
})