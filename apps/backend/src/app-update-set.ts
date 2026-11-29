import { readFile } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { runMain } from '@effect/platform-node/NodeRuntime'
import { eq, sql } from 'drizzle-orm'
import { Data, Effect, Layer } from 'effect'
import { config } from './config'
import { Database, DatabaseLive } from './db/index'
import { appUpdatePolicies } from './db/schema'
import {
  APP_UPDATE_USAGE,
  nextAppUpdatePolicy,
  parseAppUpdateArgs,
  type StoredAppUpdatePolicy,
} from './lib/app-update-cli'
import { APP_UPDATE_CACHE_TAG, toPublicAppUpdatePolicy } from './services/app-update'
import { EdgeCacheError, requestEdgeCache } from './services/edge-cache'
import { HttpClientLive } from './services/http-client'

class AppUpdateCliError extends Data.TaggedError('AppUpdateCliError')<{ readonly message: string }> {}

// Operator-only CLI for the app update policy (gekichumai/dxrating-ios#244), the runbook in apps/backend/CLAUDE.md.
// It validates the whole policy before writing, then purges the endpoint's edge copy so apps see the change at their
// next check (launch, or a return to the app after a few hours; a forced state is re-checked on every return).
// Without Cloudflare credentials the edge copy refreshes on its own within a few minutes.
const program = Effect.gen(function* () {
  const invocation = parseAppUpdateArgs(process.argv.slice(2))
  if (typeof invocation === 'string') {
    return yield* new AppUpdateCliError({ message: `${invocation}\n\n${APP_UPDATE_USAGE}` })
  }
  const { platform, command, dryRun } = invocation
  const database = yield* Database
  const rows = yield* database.query('AppUpdate.read', (db) =>
    db.select().from(appUpdatePolicies).where(eq(appUpdatePolicies.platform, platform)).limit(1),
  )
  const row = rows[0]
  const stored: StoredAppUpdatePolicy | null = row
    ? {
        latestVersion: row.latest_version,
        minimumVersion: row.minimum_version,
        storeUrl: row.store_url,
        summary: row.summary,
        changelogMarkdown: row.changelog_markdown,
      }
    : null
  const printPublic = (label: string, answer: ReturnType<typeof toPublicAppUpdatePolicy>) =>
    Effect.logInfo(
      `${label}:\n${JSON.stringify(answer.policy, null, 2)}${
        answer.problems.length > 0 ? `\nINVALID, served as the safe default: ${answer.problems.join('; ')}` : ''
      }`,
    )

  if (command.kind === 'show') {
    yield* Effect.logInfo(
      `Stored (${platform}): ${row ? JSON.stringify(stored) : 'nothing (nothing announced, nothing forced)'}`,
    )
    yield* printPublic('Served', toPublicAppUpdatePolicy(platform, row))
    return
  }

  let changelog: Record<string, string> | undefined
  if (command.kind === 'announce' && command.changelogFiles) {
    changelog = {}
    for (const [locale, path] of Object.entries(command.changelogFiles)) {
      changelog[locale] = yield* Effect.tryPromise({
        try: () => readFile(path, 'utf8'),
        catch: () => new AppUpdateCliError({ message: `Cannot read the ${locale} changelog at ${path}` }),
      })
    }
  }
  const next = nextAppUpdatePolicy(stored, command, changelog)
  if (next.kind === 'rejected') return yield* new AppUpdateCliError({ message: `Not stored: ${next.message}` })
  if (next.kind === 'unchanged') {
    yield* Effect.logInfo('Nothing to change.')
    return
  }
  const by = invocation.by ?? userInfo().username ?? 'operator'
  if (
    next.kind === 'write' &&
    next.policy.minimumVersion !== null &&
    next.policy.minimumVersion !== stored?.minimumVersion
  ) {
    yield* Effect.logWarning(
      `FORCED UPDATE: every ${platform} app below ${next.policy.minimumVersion} will show only "update required" until ` +
        'it is updated. Use this for emergencies only, and switch it off with `unforce` as soon as you can.',
    )
  }
  if (dryRun) {
    yield* Effect.logInfo(
      `Dry run, nothing written. Would store: ${next.kind === 'delete' ? 'nothing' : JSON.stringify(next.policy)}`,
    )
    return
  }
  if (next.kind === 'delete') {
    yield* database.query('AppUpdate.delete', (db) =>
      db.delete(appUpdatePolicies).where(eq(appUpdatePolicies.platform, platform)),
    )
  } else {
    const values = {
      latest_version: next.policy.latestVersion,
      minimum_version: next.policy.minimumVersion,
      store_url: next.policy.storeUrl,
      summary: next.policy.summary,
      changelog_markdown: next.policy.changelogMarkdown,
      updated_by: by,
      updated_at: sql`now()`,
    }
    yield* database.query('AppUpdate.write', (db) =>
      db
        .insert(appUpdatePolicies)
        .values({ platform, ...values })
        .onConflictDoUpdate({ target: appUpdatePolicies.platform, set: values }),
    )
  }
  const written = yield* database.query('AppUpdate.read', (db) =>
    db.select().from(appUpdatePolicies).where(eq(appUpdatePolicies.platform, platform)).limit(1),
  )
  yield* printPublic(`Stored by ${by}; apps now read`, toPublicAppUpdatePolicy(platform, written[0]))

  if (!config.edgeCache) {
    yield* Effect.logInfo('No Cloudflare credentials: the edge copy refreshes on its own within a few minutes.')
    return
  }
  yield* requestEdgeCache(config.edgeCache, 'purge_cache', [APP_UPDATE_CACHE_TAG]).pipe(
    Effect.andThen(Effect.logInfo(`Purged the edge copy (Cache-Tag ${APP_UPDATE_CACHE_TAG}).`)),
    Effect.catchTag('EdgeCacheError', (error: EdgeCacheError) =>
      Effect.logWarning('Edge purge failed; the edge copy refreshes on its own within a few minutes.', error),
    ),
  )
})

// The operator CLI is an application entry point; these layers own its pool and HTTP client.
// @effect-diagnostics-next-line strictEffectProvide:off
runMain(program.pipe(Effect.provide(Layer.mergeAll(DatabaseLive, HttpClientLive))))