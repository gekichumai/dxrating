import { ORPCError, implement, type ORPCErrorConstructorMap, type ProcedureHandlerOptions } from '@orpc/server'
import { TAG_SONG_HIDDEN_SCORE_THRESHOLD } from '@gekichumai/api-contract'
import { appContract } from './contract'
import { Database } from './db/index'
import { reportFailure, Sentry } from './lib/functions/sentry'
import {
  COMMENT_DUPLICATE_WINDOW_MS,
  COMMENT_MAX_CROSS_CHART_REPEATS,
  COMMENT_MAX_LINKS,
  type CommentRejectionReason,
  commentLinks,
  commentRateLimit,
  moderateCommentContent,
} from './services/comments/spam-guard'
import { Clock, Data, Duration, Effect, Schema, Semaphore } from 'effect'
import { HttpBody, HttpClientResponse } from 'effect/http'
import type { RequestHeadersHandlerPluginContext, ResponseHeadersHandlerPluginContext } from '@orpc/server/plugins'
import type { ApplicationServices } from './runtime'
import { handlerGen, type WithEffectContext } from '@orpc/experimental-effect'
import { authenticateAgentBearer, parseBearerToken } from './services/agent-io/auth'
import { requestOriginFromHeaders } from './services/oauth-as/resource'
import {
  authorizeDecision,
  authorizePreview,
  listOAuthGrants,
  OAuthCloudSaveDisabledError,
  OAuthPinnedSaveNotFoundError,
  OAuthProtocolError,
  revokeOAuthGrant,
} from './services/oauth-as/service'
import {
  getMyBest50,
  getMyPlateProgress,
  getMyRecommendations,
  listMyPlaylogs,
  listMyRatingSnapshots,
  listMyRecords,
  listMySaves,
  recordMyScore,
  triggerMyImport,
} from './services/agent-io/handlers'
import { AgentAuthError, AgentSaveError, AgentToolError, type AuthenticatedAgent } from './services/agent-io/principal'
import {
  createPersonalAccessToken,
  listPersonalAccessTokens,
  PatPinnedSaveNotFound,
  revokePersonalAccessToken,
} from './services/agent-io/tokens'
import { ApplicationCache } from './services/cache'
import { HttpClient } from './services/http-client'
import {
  tags,
  tagGroups,
  tagSongs,
  tagSongVotes,
  comments,
  commentReports,
  userBlocks,
  profiles,
  songAliases,
  arcadeGames,
  arcadeChains,
  arcadeVenues,
  arcadeInstallationIdentities,
  arcadeInstallations,
} from './db/schema'
import { eq, and, desc, asc, exists, gte, ilike, inArray, isNull, lte, notExists, or, sql, type SQL } from 'drizzle-orm'
import { Authentication, type BackendAuth } from './auth'
import { AppConfig } from './config'
import {
  OG_RENDER_BUSY_RETRY_AFTER_SECONDS,
  renderChartOgImageOutputEffect,
  renderSongOgImageOutputEffect,
} from './services/functions/chart-og-image/index'
import { CatalogIdentityError } from './services/catalog-identities'
import { CatalogIdentities, McpCatalogSource } from './services/application'
import { CloudSaveOptInError, FeatureFlags } from './services/feature-flags'
import { dailyPuzzleToday } from './services/daily-puzzle'
import { chartPuzzleToday } from './services/chart-puzzle/service'
import { getChartPuzzleRuntime, getDailyPuzzle } from './services/chart-puzzle/runtime'
import { clientKey } from './services/mcp/client-key'
import { walletCardRateLimit } from './services/rate-limit'
import { WalletCards } from './services/wallet/index'
import { checkExpectedUserWhenSent, expectedUserFailure, requireExpectedUser, requireSession } from './orpc-middleware'
import { CLOUD_SAVE_EXPECTED_USER_HEADER } from '@gekichumai/api-contract'
import type { Song } from '@gekichumai/dxdata'
import { dailyPuzzleNumberAt, netDailyMaintenanceWindow } from '@gekichumai/maimai-domain'
import { cloudSaveHandler } from './cloud-save-router'
import * as authSchema from './db/auth-schema'

export interface ApiContext
  extends
    WithEffectContext<ApplicationServices>,
    RequestHeadersHandlerPluginContext,
    ResponseHeadersHandlerPluginContext {
  user?: BackendAuth['$Infer']['Session']['user']
  /** When the request's session was created (signed in), for Better Auth's freshness rule */
  sessionCreatedAt?: Date
  /** The same signed-in user, as the only value `withViewer` accepts (gdp-ts `ViewerIs`) */
  viewer?: SessionViewer
  signal?: AbortSignal
}

class UnauthorizedError extends Data.TaggedError('UnauthorizedError')<{ readonly message: string }> {
  constructor() {
    super({ message: 'Unauthorized' })
  }
}

export const withCatalogIdentityErrors = <A, R>(effect: Effect.Effect<A, CatalogIdentityError, R>) =>
  effect.pipe(
    Effect.mapError((error) => {
      const code = {
        bad_request: 'BAD_REQUEST',
        not_found: 'NOT_FOUND',
        unavailable: 'SERVICE_UNAVAILABLE',
      }[error.code] as 'BAD_REQUEST' | 'NOT_FOUND' | 'SERVICE_UNAVAILABLE'
      return new ORPCError(code, { message: error.message, cause: error })
    }),
  )

type TagsListResult = {
  tags: Array<{
    id: number
    localized_name: Record<string, string>
    localized_description: Record<string, string>
    group_id: number | null
  }>
  tagGroups: Array<{ id: number; localized_name: Record<string, string>; color: string }>
  tagSongs: Array<{
    song_id: string
    sheet_type: string
    sheet_difficulty: string
    tag_id: number
    score: number
  }>
}

type AliasListResult = Array<{ song_id: string; name: string }>

const uniqueAliases = (aliases: AliasListResult): AliasListResult => {
  const seen = new Set<string>()
  return aliases.filter((alias) => {
    const key = `${alias.song_id}\u0000${alias.name}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
type TrendingCacheResult = {
  results: Array<{ songId: string; count: number }>
  dateFrom: string
  dateTo: string
}

const os = implement(appContract).$context<ApiContext>()

/** Window during which the creator of a tag-sheet association may remove it. */
const TAG_SONG_DETACH_WINDOW_MS = 60 * 60 * 1000

const tagSongScore = sql<number>`coalesce(sum(${tagSongVotes.value}), 0)::int`
const tagSongUpvotes = sql<number>`count(*) filter (where ${tagSongVotes.value} = 1)::int`
const tagSongDownvotes = sql<number>`count(*) filter (where ${tagSongVotes.value} = -1)::int`

type TagSongRow = typeof tagSongs.$inferSelect

/**
 * A legacy song ID rename can split one tag-sheet association across several
 * tag_songs rows. Every row for the same tag on the same sheet is treated as
 * one association, identified by its oldest (canonical) row.
 */
type TagSongGroup = { canonical: TagSongRow; rows: TagSongRow[]; ids: number[] }

const findTagSongGroups = Effect.fn('Tags.findGroups')(function* (tagSongIds: readonly number[]) {
  const database = yield* Database
  const catalogIdentities = yield* CatalogIdentities
  const groups = new Map<number, TagSongGroup>()
  if (tagSongIds.length === 0) return groups

  const requested = yield* database.query('Tags.findRequested', (db) =>
    db
      .select()
      .from(tagSongs)
      .where(inArray(tagSongs.id, [...tagSongIds])),
  )
  const bySheet = new Map<string, TagSongRow[]>()
  for (const row of requested) {
    const key = JSON.stringify([row.song_id, row.sheet_type, row.sheet_difficulty])
    bySheet.set(key, [...(bySheet.get(key) ?? []), row])
  }

  for (const rows of bySheet.values()) {
    const identity = yield* withCatalogIdentityErrors(
      catalogIdentities.resolveSheetInput({
        songId: rows[0].song_id,
        sheetType: rows[0].sheet_type,
        sheetDifficulty: rows[0].sheet_difficulty,
      }),
    )
    const siblings = yield* database.query('Tags.findSiblings', (db) =>
      db
        .select()
        .from(tagSongs)
        .where(
          and(
            inArray(tagSongs.song_id, identity.legacySongIds),
            eq(tagSongs.sheet_type, identity.sheetType),
            eq(tagSongs.sheet_difficulty, identity.sheetDifficulty),
            inArray(
              tagSongs.tag_id,
              rows.map((row) => row.tag_id),
            ),
          ),
        )
        .orderBy(tagSongs.id),
    )

    for (const row of rows) {
      const members = siblings.filter((sibling) => sibling.tag_id === row.tag_id)
      const groupRows = members.length > 0 ? members : [row]
      groups.set(row.id, { canonical: groupRows[0], rows: groupRows, ids: groupRows.map((member) => member.id) })
    }
  }
  return groups
})

const findTagSongGroup = (tagSongId: number) =>
  findTagSongGroups([tagSongId]).pipe(Effect.map((groups) => groups.get(tagSongId)))

const readTagSongVoteBreakdown = Effect.fn('Tags.readVoteBreakdown')(function* (group: TagSongGroup, userId: string) {
  const database = yield* Database
  const [breakdown] = yield* database.query('Tags.voteBreakdown', (db) =>
    db
      .select({
        upvotes: tagSongUpvotes,
        downvotes: tagSongDownvotes,
        score: tagSongScore,
      })
      .from(tagSongVotes)
      .where(inArray(tagSongVotes.tag_song_id, group.ids)),
  )

  const [userVote] = yield* database.query('Tags.userVote', (db) =>
    db
      .select({ value: tagSongVotes.value })
      .from(tagSongVotes)
      .where(and(inArray(tagSongVotes.tag_song_id, group.ids), eq(tagSongVotes.user_id, userId))),
  )

  return {
    tagSongId: group.canonical.id,
    upvotes: breakdown?.upvotes ?? 0,
    downvotes: breakdown?.downvotes ?? 0,
    score: breakdown?.score ?? 0,
    userVote: userVote?.value ?? null,
  }
})

// Scores of rows collapsed into one association add up: votes are kept to one
// per user per association (see tags.vote), so no voter is counted twice.
const sumTagSongScores = <T extends { score: number }>(kept: T, duplicate: T): T => ({
  ...kept,
  score: kept.score + duplicate.score,
})

// Quality gate: associations the community has buried never reach the global
// list, so filters and chips derived from it stay clean. It is applied only
// after collapsing, so a buried row cannot hide a live sibling or vice versa.
const isTagSongVisible = (tagSong: { score: number }) => tagSong.score > TAG_SONG_HIDDEN_SCORE_THRESHOLD

const tagsHandler = {
  list: os.tags.list.handler(
    handlerGen(function* ({ input }) {
      const database = yield* Database
      const catalogIdentities = yield* CatalogIdentities
      const [allTags, allGroups, allTagSongs] = yield* Effect.all(
        [
          database.query('Tags.list', (db) =>
            db
              .select({
                id: tags.id,
                localized_name: tags.localized_name,
                localized_description: tags.localized_description,
                group_id: tags.group_id,
              })
              .from(tags)
              .$withCache(),
          ),
          database.query('Tags.listGroups', (db) =>
            db
              .select({
                id: tagGroups.id,
                localized_name: tagGroups.localized_name,
                color: tagGroups.color,
              })
              .from(tagGroups)
              .$withCache(),
          ),
          database.query('Tags.listSongTags', (db) =>
            db
              .select({
                song_id: tagSongs.song_id,
                sheet_type: tagSongs.sheet_type,
                sheet_difficulty: tagSongs.sheet_difficulty,
                tag_id: tagSongs.tag_id,
                score: tagSongScore,
              })
              .from(tagSongs)
              .leftJoin(tagSongVotes, eq(tagSongVotes.tag_song_id, tagSongs.id))
              .groupBy(tagSongs.id)
              .orderBy(tagSongs.id)
              .$withCache(),
          ),
        ],
        { concurrency: 'unbounded' },
      )
      const result: TagsListResult = { tags: allTags, tagGroups: allGroups, tagSongs: allTagSongs }

      // The query cache holds raw per-row scores (a vote write invalidates it, as
      // the select reads tag_song_votes); collapsing and gating happen per
      // request so they always use the current catalog snapshot.
      const collapsed = yield* withCatalogIdentityErrors(
        catalogIdentities.collapseLegacyTagSongs(result.tagSongs, sumTagSongScores),
      )

      if (input?.idScheme === 'public') {
        const tagSongs = yield* withCatalogIdentityErrors(
          catalogIdentities.translateTagSongsToPublic(collapsed, sumTagSongScores),
        )
        return { ...result, tagSongs: tagSongs.filter(isTagSongVisible) }
      }
      return { ...result, tagSongs: collapsed.filter(isTagSongVisible) }
    }),
  ),
  attach: os.tags.attach.handler(
    handlerGen(function* ({ input, context }) {
      const database = yield* Database
      const catalogIdentities = yield* CatalogIdentities
      const user = context.user
      if (!user) return yield* new UnauthorizedError()

      const identity = yield* withCatalogIdentityErrors(catalogIdentities.resolveSheetInput(input))

      // tag_songs has no unique key over an association (legacy renames can split
      // one across rows), so concurrent attaches are serialised per sheet and tag
      // with a transaction-scoped advisory lock. The existence check runs under
      // that lock, so a race can never create a second row and a second creator +1.
      const lockKey = JSON.stringify([
        'tags.attach',
        identity.legacySongId,
        identity.sheetType,
        identity.sheetDifficulty,
        input.tagId,
      ])
      const result = yield* database
        .transaction((tx) =>
          Effect.gen(function* () {
            yield* database.query('Tags.attachLock', () =>
              tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`),
            )
            const existing = yield* database.query('Tags.findAttachment', () =>
              tx
                .select({ id: tagSongs.id })
                .from(tagSongs)
                .where(
                  and(
                    inArray(tagSongs.song_id, identity.legacySongIds),
                    eq(tagSongs.sheet_type, identity.sheetType),
                    eq(tagSongs.sheet_difficulty, identity.sheetDifficulty),
                    eq(tagSongs.tag_id, input.tagId),
                  ),
                )
                .orderBy(tagSongs.id)
                .limit(1),
            )
            if (existing.length > 0) return { id: existing[0].id, created: false }

            const [inserted] = yield* database.query('Tags.attach', () =>
              tx
                .insert(tagSongs)
                .values({
                  song_id: identity.legacySongId,
                  sheet_type: identity.sheetType,
                  sheet_difficulty: identity.sheetDifficulty,
                  tag_id: input.tagId,
                  created_by: user.id,
                })
                .returning({ id: tagSongs.id }),
            )
            // Attaching a tag is itself an endorsement, so the creator starts it at +1.
            yield* database.query('Tags.attachCreatorVote', () =>
              tx
                .insert(tagSongVotes)
                .values({ tag_song_id: inserted.id, user_id: user.id, value: 1 })
                .onConflictDoNothing(),
            )
            return { id: inserted.id, created: true }
          }),
        )
        .pipe(Effect.uninterruptible)

      return { id: result.id }
    }),
  ),
  sheetTags: os.tags.sheetTags.handler(
    handlerGen(function* ({ input }) {
      const database = yield* Database
      const catalogIdentities = yield* CatalogIdentities
      const identity = yield* withCatalogIdentityErrors(catalogIdentities.resolveSheetInput(input))

      // Grouped by tag rather than by row, so an association split across legacy
      // IDs by a rename surfaces once, under its canonical (oldest) row.
      const rows = yield* database.query('Tags.sheetTags', (db) =>
        db
          .select({
            id: sql<number>`min(${tagSongs.id})`.mapWith(tagSongs.id),
            tag_id: tagSongs.tag_id,
            created_at: sql<Date>`(array_agg(${tagSongs.created_at} order by ${tagSongs.id}))[1]`.mapWith(
              tagSongs.created_at,
            ),
            created_by: sql<string>`(array_agg(${tagSongs.created_by} order by ${tagSongs.id}))[1]`,
            upvotes: tagSongUpvotes,
            downvotes: tagSongDownvotes,
            score: tagSongScore,
          })
          .from(tagSongs)
          .leftJoin(tagSongVotes, eq(tagSongVotes.tag_song_id, tagSongs.id))
          .where(
            and(
              inArray(tagSongs.song_id, identity.legacySongIds),
              eq(tagSongs.sheet_type, identity.sheetType),
              eq(tagSongs.sheet_difficulty, identity.sheetDifficulty),
            ),
          )
          .groupBy(tagSongs.tag_id)
          .orderBy(sql`min(${tagSongs.id})`),
      )

      // Unlike tags.list this endpoint returns buried associations too, so the
      // sheet view can offer them behind a "hidden tags" disclosure.
      return rows.map((row) => ({
        ...row,
        song_id: input.songId,
        sheet_id: input.sheetId,
        sheet_type: input.sheetType,
        sheet_difficulty: input.sheetDifficulty,
      }))
    }),
  ),
  vote: os.tags.vote.use(requireSession).handler(
    handlerGen(function* ({ input, context }) {
      const database = yield* Database
      const user = context.user

      const group = yield* findTagSongGroup(input.tagSongId)
      if (!group) return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'Tag association not found' }))

      // Votes always land on the canonical row, and any the user left on sibling
      // rows are dropped, keeping one vote per user per association.
      const siblingIds = group.ids.filter((id) => id !== group.canonical.id)
      yield* database
        .transaction((tx) =>
          Effect.gen(function* () {
            if (siblingIds.length > 0) {
              yield* database.query('Tags.dropSiblingVotes', () =>
                tx
                  .delete(tagSongVotes)
                  .where(and(eq(tagSongVotes.user_id, user.id), inArray(tagSongVotes.tag_song_id, siblingIds))),
              )
            }
            yield* database.query('Tags.vote', () =>
              tx
                .insert(tagSongVotes)
                .values({ tag_song_id: group.canonical.id, user_id: user.id, value: input.value })
                .onConflictDoUpdate({
                  target: [tagSongVotes.tag_song_id, tagSongVotes.user_id],
                  set: { value: input.value, updated_at: sql`now()` },
                }),
            )
          }),
        )
        .pipe(Effect.uninterruptible)

      return yield* readTagSongVoteBreakdown(group, user.id)
    }),
  ),
  detach: os.tags.detach.use(requireSession).handler(
    handlerGen(function* ({ input, context }) {
      const database = yield* Database
      const user = context.user

      const group = yield* findTagSongGroup(input.tagSongId)
      if (!group) return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'Tag association not found' }))
      // Removing an association removes every row it spans, so the caller must
      // have created all of them; nobody can take down someone else's row.
      if (group.rows.some((row) => row.created_by !== user.id)) {
        return yield* Effect.fail(
          new ORPCError('FORBIDDEN', { message: 'Only the creator of a tag association may remove it' }),
        )
      }
      // Rows are ordered oldest first, so the canonical row bounds the window.
      const now = yield* Clock.currentTimeMillis
      if (now - group.canonical.created_at.getTime() > TAG_SONG_DETACH_WINDOW_MS) {
        return yield* Effect.fail(
          new ORPCError('FORBIDDEN', {
            message: 'Tag associations can only be removed within an hour of being created',
          }),
        )
      }

      // Votes are removed by the tag_song_votes foreign key cascade.
      yield* database
        .query('Tags.detach', (db) => db.delete(tagSongs).where(inArray(tagSongs.id, group.ids)))
        .pipe(Effect.uninterruptible)

      return { success: true }
    }),
  ),
}

const moderateComment = Effect.fn('Comments.moderate')(function* (
  viewerId: string | undefined,
  commentId: number,
  action: 'report' | 'block',
) {
  if (!viewerId) return yield* Effect.fail(new ORPCError('UNAUTHORIZED'))
  const database = yield* Database
  const result = yield* database.transaction((tx) =>
    Effect.gen(function* () {
      const [comment] = yield* database.query('Comments.findAuthor', () =>
        tx
          .select({ authorId: comments.created_by, content: comments.content })
          .from(comments)
          .where(eq(comments.id, commentId))
          .for('share'),
      )
      if (!comment) return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'Comment not found' }))
      if (comment.authorId === viewerId)
        return yield* Effect.fail(new ORPCError('BAD_REQUEST', { message: 'Cannot report or block yourself' }))
      yield* database.query('Comments.report', () =>
        tx
          .insert(commentReports)
          .values({ reporter_id: viewerId, comment_id: commentId, action })
          .onConflictDoNothing(),
      )
      if (action === 'block') {
        yield* database.query('Comments.blockAuthor', () =>
          tx.insert(userBlocks).values({ blocker_id: viewerId, blocked_id: comment.authorId }).onConflictDoNothing(),
        )
      }
      return { success: true, author_id: comment.authorId, content: comment.content }
    }),
  )
  // Every report/block reaches the operator (App Review guideline 1.2): one Sentry issue per
  // comment, so the first report alerts and repeats group under it. Triage with moderate-comments.ts.
  yield* Effect.sync(() =>
    Sentry.captureMessage(`Comment ${action === 'block' ? 'author blocked' : 'reported'}: #${commentId}`, {
      level: 'warning',
      fingerprint: ['comment-moderation', String(commentId)],
      tags: { moderation_action: action, comment_id: String(commentId) },
      extra: { commentId, authorId: result.author_id, reporterId: viewerId, content: result.content.slice(0, 500) },
    }),
  )
  return { success: result.success, author_id: result.author_id }
})

const rejectComment = (reason: CommentRejectionReason, message: string, retryAfterSeconds?: number) =>
  Effect.fail(
    new ORPCError('BAD_REQUEST', { message, data: retryAfterSeconds ? { reason, retryAfterSeconds } : { reason } }),
  )

/**
 * Rate, link-count and OpenAI moderation checks before a comment is stored (services/comments/spam-guard.ts). The
 * repost check runs with the insert, under the author's lock (insertCommentUnlessRepost)
 */
const guardCommentSpam = Effect.fn('Comments.guardSpam')(function* (userId: string, content: string) {
  const retryAfterSeconds = commentRateLimit.take(userId)
  if (retryAfterSeconds > 0)
    return yield* rejectComment(
      'rate_limited',
      `Too many comments. Retry in ${retryAfterSeconds} seconds.`,
      retryAfterSeconds,
    )

  if (commentLinks(content).length > COMMENT_MAX_LINKS)
    return yield* rejectComment('too_many_links', `A comment may contain at most ${COMMENT_MAX_LINKS} links.`)

  const config = yield* AppConfig
  const verdict = yield* Effect.promise(() => moderateCommentContent(content, config.openaiApiKey))
  if (verdict.flagged) {
    Sentry.captureMessage('Comment rejected by moderation', {
      level: 'info',
      fingerprint: ['comment-moderation-rejected'],
      tags: { moderation_action: 'auto_reject' },
      extra: { userId, categories: verdict.categories, content: content.slice(0, 500) },
    })
    return yield* rejectComment('flagged', 'This comment was flagged by automated moderation.')
  }
})

const commentsHandler = {
  report: os.comments.report.handler(
    handlerGen(function* ({ input, context }) {
      return yield* moderateComment(context.user?.id, input.commentId, 'report')
    }),
  ),
  blockAuthor: os.comments.blockAuthor.handler(
    handlerGen(function* ({ input, context }) {
      return yield* moderateComment(context.user?.id, input.commentId, 'block')
    }),
  ),
  create: os.comments.create.handler(
    handlerGen(function* ({ input, context }) {
      const database = yield* Database
      const catalogIdentities = yield* CatalogIdentities
      const user = context.user
      if (!user) {
        return yield* new UnauthorizedError()
      }

      const identity = yield* withCatalogIdentityErrors(catalogIdentities.resolveSheetInput(input))

      const parentId = input.parentId
      if (parentId !== undefined) {
        const [parent] = yield* database.query('Comments.findParent', (db) =>
          db
            .select({
              song_id: comments.song_id,
              sheet_type: comments.sheet_type,
              sheet_difficulty: comments.sheet_difficulty,
            })
            .from(comments)
            .where(eq(comments.id, parentId))
            .limit(1),
        )
        if (!parent) {
          return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'Parent comment not found' }))
        }
        if (
          !identity.legacySongIds.includes(parent.song_id) ||
          parent.sheet_type !== identity.sheetType ||
          parent.sheet_difficulty !== identity.sheetDifficulty
        ) {
          return yield* Effect.fail(
            new ORPCError('BAD_REQUEST', { message: 'Parent comment belongs to a different chart' }),
          )
        }
      }

      yield* guardCommentSpam(user.id, input.content)

      const newComment = yield* database.transaction((tx) =>
        Effect.gen(function* () {
          // One author's comments are checked and stored one at a time, so two identical requests in flight can't
          // both pass the repost check
          yield* database.query('Comments.lockAuthor', () =>
            tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`comments:${user.id}`}))`),
          )
          const since = new Date(Date.now() - COMMENT_DUPLICATE_WINDOW_MS)
          // Matched in SQL against every comment of the window, not a sample of recent rows, with one normalization
          // for both sides (NFKC, lower case, runs of white space as one space, trimmed): JavaScript and Postgres
          // lower-case and trim some characters differently
          const normalize = (text: SQL | string) =>
            sql`lower(btrim(regexp_replace(normalize(${text}, NFKC), ${'\\s+'}, ' ', 'g')))`
          const same = yield* database.query('Comments.sameTextByAuthor', () =>
            tx
              .select({
                song_id: comments.song_id,
                sheet_type: comments.sheet_type,
                sheet_difficulty: comments.sheet_difficulty,
              })
              .from(comments)
              .where(
                and(
                  eq(comments.created_by, user.id),
                  gte(comments.created_at, since),
                  sql`${normalize(sql`${comments.content}`)} = ${normalize(input.content)}`,
                ),
              ),
          )
          // The same text again on the same chart (under any of its song IDs), or pasted across several charts, is a
          // repost: a short "great chart!" on a second chart is still fine
          const sameChart = same.some(
            (row) =>
              identity.legacySongIds.includes(row.song_id) &&
              row.sheet_type === identity.sheetType &&
              row.sheet_difficulty === identity.sheetDifficulty,
          )
          if (sameChart || same.length >= COMMENT_MAX_CROSS_CHART_REPEATS)
            return yield* rejectComment('duplicate', 'You already posted this comment.')
          return yield* database.query('Comments.create', () =>
            tx
              .insert(comments)
              .values({
                song_id: identity.legacySongId,
                sheet_type: identity.sheetType,
                sheet_difficulty: identity.sheetDifficulty,
                parent_id: input.parentId,
                content: input.content,
                created_by: user.id,
              })
              .returning({ id: comments.id, created_at: comments.created_at }),
          )
        }),
      )

      return newComment[0]
    }),
  ),
  list: os.comments.list.handler(
    handlerGen(function* ({ input, context }) {
      const database = yield* Database
      const catalogIdentities = yield* CatalogIdentities
      const viewerId = context.user?.id
      const identity = yield* withCatalogIdentityErrors(catalogIdentities.resolveSheetInput(input))
      const result = yield* database.query('Comments.list', (db) =>
        db
          .select({
            id: comments.id,
            author_id: comments.created_by,
            parent_id: comments.parent_id,
            created_at: comments.created_at,
            content: comments.content,
            display_name: profiles.display_name,
          })
          .from(comments)
          .leftJoin(profiles, eq(profiles.id, comments.created_by))
          .where(
            and(
              isNull(comments.removed_at),
              viewerId
                ? notExists(
                    db
                      .select({ id: commentReports.id })
                      .from(commentReports)
                      .where(and(eq(commentReports.reporter_id, viewerId), eq(commentReports.comment_id, comments.id))),
                  )
                : undefined,
              viewerId
                ? notExists(
                    db
                      .select({ id: userBlocks.blocked_id })
                      .from(userBlocks)
                      .where(and(eq(userBlocks.blocker_id, viewerId), eq(userBlocks.blocked_id, comments.created_by))),
                  )
                : undefined,
              inArray(comments.song_id, identity.legacySongIds),
              eq(comments.sheet_type, identity.sheetType),
              eq(comments.sheet_difficulty, identity.sheetDifficulty),
            ),
          )
          .orderBy(desc(comments.created_at)),
      )

      return result
    }),
  ),
}

const aliasesHandler = {
  list: os.aliases.list.handler(
    handlerGen(function* ({ input }) {
      const database = yield* Database
      const catalogIdentities = yield* CatalogIdentities
      const rows = yield* database.query('Aliases.list', (db) =>
        db
          .select({
            song_id: songAliases.song_id,
            name: songAliases.name,
          })
          .from(songAliases)
          .orderBy(songAliases.id)
          .$withCache(),
      )
      // The same name can be submitted for a song more than once; list it once, in submission order
      const result = uniqueAliases(rows)

      if (input?.idScheme === 'public') {
        const publicIds = yield* withCatalogIdentityErrors(
          catalogIdentities.translateSongIdsToPublic(result.map((alias) => alias.song_id)),
        )
        // Legacy ids of a renamed song share one public id, so their aliases can coincide after translation
        return uniqueAliases(
          result.flatMap((alias) => {
            const songId = publicIds.get(alias.song_id)
            return songId === undefined ? [] : [{ ...alias, song_id: songId }]
          }),
        )
      }
      return result
    }),
  ),
  create: os.aliases.create.handler(
    handlerGen(function* ({ input, context }) {
      const database = yield* Database
      const catalogIdentities = yield* CatalogIdentities
      const user = context.user
      if (!user) return yield* new UnauthorizedError()

      const identity = yield* withCatalogIdentityErrors(catalogIdentities.resolveSongInput(input.songId))

      const res = yield* database
        .query('Aliases.create', (db) =>
          db
            .insert(songAliases)
            .values({
              song_id: identity.legacySongId,
              name: input.name,
              created_by: user.id,
            })
            .returning({ id: songAliases.id }),
        )
        .pipe(Effect.uninterruptible)

      return res[0]
    }),
  ),
}

import { fetchPublicNetAssetEffect, netGatewayStatusEffect, type NetGatewayStatus } from './lib/functions/client'
import { netAssetFromSource } from './lib/functions/parsePlayerProfile'
import { shippedNetAssetIndex } from './services/net-assets/asset-index'
import { loadHostedAssetEffect, PLAYER_PROFILE_ASSETS_TIMEOUT } from './services/net-assets/player-profile'
import { resolveVerifiedNetAssetOutcome } from './services/net-assets/vocabulary'
import { netImportOrpcError } from './services/functions/fetch-net-records/answer'
import { runNetImport } from './services/functions/fetch-net-records/run'
import { detectRequestLocale } from './lib/auth-locale'
import * as lxnsService from './services/lxns/viewer'
import * as maishiftService from './services/maishift/viewer'
import * as divingFishService from './services/diving-fish/viewer'
import * as kamaitachiService from './services/kamaitachi/viewer'
import { UpstreamOAuthStateInvalid, UpstreamOAuthStateMismatch } from './services/upstream-oauth/connection'
import { withViewer, type SessionViewer } from './proofs/viewer-is'
import { listPublicAnnouncements } from './services/announcements'
import { getAppUpdatePolicy } from './services/app-update'

const TrendingSeriesSchema = Schema.Struct({
  breakdown_value: Schema.optional(Schema.Unknown),
  aggregated_value: Schema.optional(Schema.Finite),
})
const TrendingResponseSchema = Schema.Struct({
  results: Schema.Array(Schema.Union([TrendingSeriesSchema, Schema.Array(TrendingSeriesSchema)])),
})

const queryTrending = Effect.fn('Analytics.queryTrending')(function* (projectId: string, apiKey: string) {
  const http = yield* HttpClient
  const response = yield* http.post(`https://us.posthog.com/api/projects/${projectId}/query/`, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: HttpBody.jsonUnsafe({
      query: {
        kind: 'TrendsQuery',
        series: [{ kind: 'EventsNode', event: 'sheet_content_viewed', math: 'total' }],
        breakdownFilter: { breakdowns: [{ property: 'song_id', type: 'event' }] },
        dateRange: { date_from: '-7d' },
        interval: 'day',
        filterTestAccounts: true,
      },
    }),
  })
  if (response.status < 200 || response.status >= 300) {
    yield* Effect.sync(() => reportFailure(new Error(`PostHog query failed: ${response.status}`)))
    return undefined
  }
  return yield* HttpClientResponse.schemaBodyJson(TrendingResponseSchema)(response)
}, Effect.scoped)

const analyticsHandler = {
  trending: os.analytics.trending.handler(
    handlerGen(function* ({ input }) {
      const cache = yield* ApplicationCache
      const catalogIdentities = yield* CatalogIdentities
      const config = yield* AppConfig
      const cacheKey = 'analytics:trending'
      const cached = yield* cache.get<TrendingCacheResult>(cacheKey)
      let result: TrendingCacheResult
      if (cached) {
        yield* Effect.sync(() => Sentry.metrics.count('cache.hit', 1, { attributes: { key: cacheKey } }))
        result = cached
      } else {
        yield* Effect.sync(() => Sentry.metrics.count('cache.miss', 1, { attributes: { key: cacheKey } }))

        const { projectId, apiKey } = config.posthog
        if (!projectId || !apiKey) {
          result = { results: [], dateFrom: '', dateTo: '' }
        } else {
          const data = yield* queryTrending(projectId, apiKey)
          if (!data) {
            result = { results: [], dateFrom: '', dateTo: '' }
          } else {
            const series = data.results.flat()

            const songCounts = new Map<string, number>()
            for (const s of series) {
              if (!s.breakdown_value) continue
              const songId = String(s.breakdown_value)
              if (songId === '$$_posthog_breakdown_other_$$') continue
              const total = s.aggregated_value ?? 0
              songCounts.set(songId, (songCounts.get(songId) ?? 0) + total)
            }

            const results = [...songCounts.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([songId, count]) => ({ songId, count }))

            const now = new Date(yield* Clock.currentTimeMillis)
            const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
            result = {
              results,
              dateFrom: weekAgo.toISOString().split('T')[0],
              dateTo: now.toISOString().split('T')[0],
            }
            yield* cache.set(cacheKey, result, 60 * 60 * 1000) // 1 hour TTL
          }
        }
      }

      if (input?.idScheme === 'public') {
        const results = yield* withCatalogIdentityErrors(catalogIdentities.translateSongCountsToPublic(result.results))
        return {
          ...result,
          results: results.map(({ songId }) => ({ songId })),
        }
      }
      return { ...result, results: result.results.map(({ songId }) => ({ songId })) }
    }),
  ),
}

type ArcadeInstallationResponse = {
  id: string
  gameId: string
  gameName: string
  machineCount?: number
  version?: string
  cabinetModel?: string
  status?: string
  region?: string
  network?: string
  price?: string
  condition?: string
  confidence?: number
  observedAt: string
}

function normalizeArcadeSearch(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function escapeArcadeSearch(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')
}

const loadArcadeInstallations = Effect.fn('Arcades.loadInstallations')(function* (venueIds: bigint[]) {
  const database = yield* Database
  const grouped = new Map<string, ArcadeInstallationResponse[]>()
  if (venueIds.length === 0) return grouped

  const rows = yield* database.query('Arcades.loadInstallations', (db) =>
    db
      .select({
        id: arcadeInstallations.id,
        installationIdentityId: arcadeInstallations.installation_identity_id,
        publicId: arcadeInstallationIdentities.public_id,
        venueId: arcadeInstallations.venue_id,
        gameId: arcadeInstallations.game_id,
        gameName: arcadeGames.name,
        machineCount: arcadeInstallations.machine_count,
        version: arcadeInstallations.version,
        cabinetModel: arcadeInstallations.cabinet_model,
        status: arcadeInstallations.status,
        region: arcadeInstallations.region,
        network: arcadeInstallations.network,
        price: arcadeInstallations.price,
        condition: arcadeInstallations.condition,
        confidence: arcadeInstallations.confidence,
        observedAt: arcadeInstallations.observed_at,
        source: arcadeInstallations.source,
      })
      .from(arcadeInstallations)
      .innerJoin(
        arcadeInstallationIdentities,
        eq(arcadeInstallationIdentities.id, arcadeInstallations.installation_identity_id),
      )
      .innerJoin(arcadeGames, eq(arcadeGames.id, arcadeInstallations.game_id))
      .where(and(inArray(arcadeInstallations.venue_id, venueIds), isNull(arcadeInstallations.absent_since)))
      .orderBy(
        asc(arcadeInstallations.venue_id),
        asc(arcadeGames.name),
        asc(arcadeInstallations.game_id),
        asc(arcadeInstallations.region),
        asc(arcadeInstallations.network),
        asc(arcadeInstallations.version),
        asc(arcadeInstallations.cabinet_model),
        asc(arcadeInstallations.source),
        asc(arcadeInstallations.id),
      ),
  )

  const logicalInstallations = new Map<string, Array<(typeof rows)[number]>>()

  for (const row of rows) {
    const identity = row.installationIdentityId.toString()
    const existing = logicalInstallations.get(identity)
    if (!existing) {
      logicalInstallations.set(identity, [row])
      continue
    }
    existing.push(row)
  }

  type InstallationRow = (typeof rows)[number]
  const compareCandidates = (left: InstallationRow, right: InstallationRow) => {
    const confidence = (right.confidence ?? -1) - (left.confidence ?? -1)
    if (confidence !== 0) return confidence

    const observedAt = right.observedAt.getTime() - left.observedAt.getTime()
    if (observedAt !== 0) return observedAt

    const source = left.source.localeCompare(right.source)
    if (source !== 0) return source

    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  }
  const compareFreshness = (left: InstallationRow, right: InstallationRow) => {
    const observedAt = right.observedAt.getTime() - left.observedAt.getTime()
    if (observedAt !== 0) return observedAt

    const source = left.source.localeCompare(right.source)
    if (source !== 0) return source

    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  }
  const selectFact = <T>(
    candidates: InstallationRow[],
    read: (candidate: InstallationRow) => T | null,
  ): T | undefined => {
    const selected = candidates.filter((candidate) => read(candidate) !== null).sort(compareCandidates)[0]
    return selected ? (read(selected) ?? undefined) : undefined
  }

  for (const candidates of logicalInstallations.values()) {
    const winner = [...candidates].sort(compareCandidates)[0]
    const freshest = [...candidates].sort(compareFreshness)[0]
    const venueId = winner.venueId.toString()
    const installations = grouped.get(venueId) ?? []
    installations.push({
      id: winner.publicId,
      gameId: winner.gameId,
      gameName: winner.gameName,
      machineCount: selectFact(candidates, (candidate) => candidate.machineCount),
      version: winner.version ?? undefined,
      cabinetModel: winner.cabinetModel ?? undefined,
      status: selectFact(candidates, (candidate) => candidate.status),
      region: winner.region ?? undefined,
      network: winner.network ?? undefined,
      price: selectFact(candidates, (candidate) => candidate.price),
      condition: selectFact(candidates, (candidate) => candidate.condition),
      confidence: selectFact(candidates, (candidate) => candidate.confidence),
      observedAt: freshest.observedAt.toISOString(),
    })
    grouped.set(venueId, installations)
  }

  return grouped
})

function serializeArcadeVenue(
  venue: typeof arcadeVenues.$inferSelect,
  installations: Map<string, ArcadeInstallationResponse[]>,
) {
  const internalId = venue.id.toString()
  return {
    id: venue.public_id,
    name: venue.name,
    chainId: venue.chain_id ?? undefined,
    countryCode: venue.country_code ?? undefined,
    region: venue.region ?? undefined,
    city: venue.city ?? undefined,
    address: venue.address ?? undefined,
    postalCode: venue.postal_code ?? undefined,
    phone: venue.phone ?? undefined,
    websiteUrl: venue.website_url ?? undefined,
    timezone: venue.timezone ?? undefined,
    latitude: venue.latitude ?? undefined,
    longitude: venue.longitude ?? undefined,
    installations: installations.get(internalId) ?? [],
  }
}

const arcadesHandler = {
  games: os.arcades.games.handler(
    handlerGen(function* () {
      const database = yield* Database
      const items = yield* database.query('Arcades.listGames', (db) =>
        db
          .select({
            id: arcadeGames.id,
            name: arcadeGames.name,
            manufacturer: arcadeGames.manufacturer,
          })
          .from(arcadeGames)
          .where(eq(arcadeGames.active, true))
          .orderBy(asc(arcadeGames.name), asc(arcadeGames.id)),
      )

      return { items }
    }),
  ),
  venues: os.arcades.venues.handler(
    handlerGen(function* ({ input }) {
      const database = yield* Database
      const db = database.db
      // A venue whose every installation went absent is closed, or came only from a source that is no longer crawled
      // (such as the national Chinese list, gekichumai/meta#8). Venues without any installation rows stay listed.
      const listedVenue = or(
        notExists(
          db
            .select({ value: sql`1` })
            .from(arcadeInstallations)
            .where(eq(arcadeInstallations.venue_id, arcadeVenues.id)),
        ),
        exists(
          db
            .select({ value: sql`1` })
            .from(arcadeInstallations)
            .where(and(eq(arcadeInstallations.venue_id, arcadeVenues.id), isNull(arcadeInstallations.absent_since))),
        ),
      )!
      const filters: SQL[] = [listedVenue]

      if (
        input.minLatitude !== undefined &&
        input.minLongitude !== undefined &&
        input.maxLatitude !== undefined &&
        input.maxLongitude !== undefined
      ) {
        filters.push(
          gte(arcadeVenues.latitude, input.minLatitude),
          lte(arcadeVenues.latitude, input.maxLatitude),
          gte(arcadeVenues.longitude, input.minLongitude),
          lte(arcadeVenues.longitude, input.maxLongitude),
        )
      }

      if (input.query) {
        const pattern = `%${escapeArcadeSearch(input.query)}%`
        const normalized = normalizeArcadeSearch(input.query)
        const normalizedPattern = normalized ? `%${escapeArcadeSearch(normalized)}%` : undefined
        filters.push(
          or(
            ilike(arcadeVenues.name, pattern),
            ilike(arcadeVenues.address, pattern),
            ilike(arcadeVenues.city, pattern),
            ilike(arcadeVenues.region, pattern),
            normalizedPattern ? ilike(arcadeVenues.normalized_name, normalizedPattern) : undefined,
            normalizedPattern ? ilike(arcadeVenues.normalized_address, normalizedPattern) : undefined,
          )!,
        )
      }

      if (input.chains) {
        filters.push(inArray(arcadeVenues.chain_id, input.chains))
      }

      if (input.games || input.status) {
        const installationFilters = [
          eq(arcadeInstallations.venue_id, arcadeVenues.id),
          isNull(arcadeInstallations.absent_since),
        ]
        if (input.games) installationFilters.push(inArray(arcadeInstallations.game_id, input.games))
        if (input.status) installationFilters.push(eq(arcadeInstallations.status, input.status))
        filters.push(
          exists(
            db
              .select({ value: sql`1` })
              .from(arcadeInstallations)
              .where(and(...installationFilters)),
          ),
        )
      }

      const [rows, chains] = yield* Effect.all(
        [
          database.query('Arcades.listVenues', (db) =>
            db
              .select()
              .from(arcadeVenues)
              .where(and(...filters))
              .orderBy(asc(arcadeVenues.normalized_name), asc(arcadeVenues.id)),
          ),
          database.query('Arcades.listChains', (db) =>
            db
              .select({
                id: arcadeChains.id,
                name: arcadeChains.name,
                countryCodes: arcadeChains.country_codes,
              })
              .from(arcadeChains)
              .where(
                exists(
                  db
                    .select({ value: sql`1` })
                    .from(arcadeVenues)
                    .where(and(eq(arcadeVenues.chain_id, arcadeChains.id), listedVenue)),
                ),
              )
              .orderBy(asc(arcadeChains.name), asc(arcadeChains.id)),
          ),
        ],
        { concurrency: 'unbounded' },
      )

      const installations = yield* loadArcadeInstallations(rows.map((venue) => venue.id))

      return {
        items: rows.map((venue) => serializeArcadeVenue(venue, installations)),
        chains,
      }
    }),
  ),
  venue: os.arcades.venue.handler(
    handlerGen(function* ({ input }) {
      const database = yield* Database
      const [venue] = yield* database.query('Arcades.findVenue', (db) =>
        db.select().from(arcadeVenues).where(eq(arcadeVenues.public_id, input.id)).limit(1),
      )
      if (!venue) {
        return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'Arcade venue not found' }))
      }

      const installations = yield* loadArcadeInstallations([venue.id])
      return serializeArcadeVenue(venue, installations)
    }),
  ),
}

/** Looks songs up in the published catalog: public song IDs, and the legacy IDs that pages indexed before still name */
const ogImageSongLookup = Effect.gen(function* () {
  const catalogIdentities = yield* CatalogIdentities
  const catalogSource = yield* McpCatalogSource
  const catalog = yield* catalogSource.current.pipe(
    Effect.mapError(
      (cause) => new ORPCError('SERVICE_UNAVAILABLE', { message: 'The song catalog is still loading', cause }),
    ),
  )
  return (songId: string) =>
    Effect.gen(function* () {
      const published = catalog.songsById.get(songId)
      if (published) return published.song
      // a public ID the published catalog lacks names no song; only legacy IDs need the identity mapping
      if (songId.startsWith('dsng_') || songId.startsWith('dsht_')) return null
      const publicIds = yield* withCatalogIdentityErrors(catalogIdentities.translateSongIdsToPublic([songId]))
      const publicId = publicIds.get(songId)
      return (publicId === undefined ? undefined : catalog.songsById.get(publicId)?.song) ?? null
    })
})

/** A render refused because the renderer is busy (makeOgRenderGate): 429 with `Retry-After`, which crawlers follow */
const ogRendererBusy = (resHeaders: Headers | undefined) => () =>
  Effect.sync(() => resHeaders?.set('Retry-After', String(OG_RENDER_BUSY_RETRY_AFTER_SECONDS))).pipe(
    Effect.andThen(
      Effect.fail(
        new ORPCError('TOO_MANY_REQUESTS', {
          message: `The image renderer is busy. Retry in ${OG_RENDER_BUSY_RETRY_AFTER_SECONDS} seconds.`,
          data: { retryAfterSeconds: OG_RENDER_BUSY_RETRY_AFTER_SECONDS },
        }),
      ),
    ),
  )

const chartOgImageHandler = {
  render: os.chartOgImage.render.handler(
    handlerGen(function* ({ input, context }) {
      const lookupSong = yield* ogImageSongLookup
      const output = yield* renderChartOgImageOutputEffect(input, lookupSong).pipe(
        Effect.catchTag('ChartOgBusyError', ogRendererBusy(context.resHeaders)),
      )
      if (!output) {
        return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'Chart not found' }))
      }

      return { ...output, headers: Object.fromEntries(new Headers(output.headers)) }
    }),
  ),
}

const songOgImageHandler = {
  render: os.songOgImage.render.handler(
    handlerGen(function* ({ input, context }) {
      const lookupSong = yield* ogImageSongLookup
      const output = yield* renderSongOgImageOutputEffect(input, lookupSong).pipe(
        Effect.catchTag('ChartOgBusyError', ogRendererBusy(context.resHeaders)),
      )
      if (!output) {
        return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'Song not found' }))
      }

      return { ...output, headers: Object.fromEntries(new Headers(output.headers)) }
    }),
  ),
}

const maimaiHandler = {
  fetchRecords: os.maimai.fetchRecords.handler(
    handlerGen(function* ({ input, context }) {
      const { id, password, region, playlogDetails } = input
      // A NET failure is an answer, not a server error: 503 for maintenance, 400 for a rejected login, 502 otherwise,
      // with a sentence in the request's language (gekichumai/dxrating-ios#242)
      return yield* runNetImport(
        region,
        { id, password },
        {
          kind: 'records',
          route: 'api',
          ...(playlogDetails
            ? { playlogDetails: { after: playlogDetails.after ? new Date(playlogDetails.after) : null } }
            : {}),
        },
        { locale: detectRequestLocale(context.reqHeaders) },
      ).pipe(Effect.mapError((error) => netImportOrpcError(error, context.resHeaders)))
    }),
  ),
}

// One probe per region at a time: concurrent callers on a cold or expired cache wait for it and read its result
const netStatusProbeLocks = { intl: Semaphore.makeUnsafe(1), jp: Semaphore.makeUnsafe(1) }

const maimaiNetHandler = {
  // The import UI warns before people try while SEGA's maintenance is on. Checked at most every 5 minutes per region,
  // with one anonymous request to the login page. Inside a server's daily window it is in maintenance whatever the probe
  // saw: the SEGA ID gateway stays up while maimaidx-eng.com refuses connections from 1:00 to 2:00 JST (meta#99).
  status: os.maimaiNet.status.handler(
    handlerGen(function* () {
      const cache = yield* ApplicationCache
      type Cached = { status: NetGatewayStatus; checkedAt: string }
      const regionStatus = Effect.fn('Maimai.netStatus')(function* (region: 'intl' | 'jp') {
        const key = `net-status:${region}` as const
        const cached = yield* cache.get<Cached>(key)
        if (cached) return cached
        return yield* Semaphore.withPermit(
          netStatusProbeLocks[region],
          Effect.gen(function* () {
            const settled = yield* cache.get<Cached>(key)
            if (settled) return settled
            const status = yield* netGatewayStatusEffect(region)
            const checkedAt = new Date(yield* Clock.currentTimeMillis).toISOString()
            const result: Cached = { status, checkedAt }
            yield* cache.set(key, result, 5 * 60 * 1000)
            return result
          }),
        )
      })
      const [intl, jp] = yield* Effect.all([regionStatus('intl'), regionStatus('jp')], { concurrency: 'unbounded' })
      const now = yield* Clock.currentTimeMillis
      const withDailyWindow = (region: 'intl' | 'jp', result: Cached): Cached =>
        netDailyMaintenanceWindow(region, now) ? { ...result, status: 'maintenance' } : result
      return { intl: withDailyWindow('intl', intl), jp: withDailyWindow('jp', jp) }
    }),
  ),
  resolveIcon: os.maimaiNet.resolveIcon.handler(
    handlerGen(function* ({ input }) {
      const asset = netAssetFromSource(`/maimai-mobile/img/Icon/${input.iconKey}.png`, 'icon', input.region)
      if (!asset) return { iconUrl: null }
      const outcome = yield* resolveVerifiedNetAssetOutcome(asset, {
        index: shippedNetAssetIndex(),
        loadNetImage: (ref) => fetchPublicNetAssetEffect(input.region, ref),
        loadHostedAsset: loadHostedAssetEffect,
      }).pipe(
        Effect.timeoutOrElse({
          duration: PLAYER_PROFILE_ASSETS_TIMEOUT,
          orElse: () => Effect.succeed({ outcome: 'timeout' as const }),
        }),
        Effect.catch((error) =>
          Effect.sync(() => {
            reportFailure(error, {
              level: 'warning',
              tags: { component: 'net-assets', 'net_asset.kind': 'icon' },
            })
            return { outcome: 'error' as const }
          }),
        ),
      )
      return { iconUrl: 'url' in outcome ? (outcome.url ?? null) : null }
    }),
  ),
}

const lxnsHandler = {
  authorize: os.lxns.authorize.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      const url = yield* withViewer(viewer, (named, proof) => lxnsService.generateAuthorizationUrl(named, proof))
      return { url }
    }),
  ),
  // The OAuth callback forwards code and state to the web (or the iOS app), which completes here with its own session.
  complete: os.lxns.complete.handler(
    handlerGen(function* ({ input, context }) {
      const viewer = context.viewer
      yield* (
        viewer
          ? withViewer(viewer, (named, proof) =>
              lxnsService.completeAuthorization(named, proof, input.code, input.state),
            )
          : lxnsService.discardAuthorization(input.code, input.state)
      ).pipe(
        // A stale, replayed or forged state is the caller's problem (400), not a server failure
        Effect.catchTag('LxnsStateInvalid', (error) =>
          Effect.fail(new ORPCError('BAD_REQUEST', { message: error.message, data: { reason: 'invalid_state' } })),
        ),
        Effect.catchTag('LxnsStateMismatch', (error) =>
          Effect.fail(
            error.signedIn
              ? new ORPCError('FORBIDDEN', { message: error.message, data: { reason: 'session_mismatch' } })
              : new ORPCError('UNAUTHORIZED', { message: error.message, data: { reason: 'not_signed_in' } }),
          ),
        ),
      )
      return { success: true as const }
    }),
  ),
  status: os.lxns.status.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      return yield* withViewer(viewer, (named, proof) => lxnsService.getConnectionStatus(named, proof))
    }),
  ),
  start: os.lxns.start.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      const [duration, rawScores] = yield* Effect.timed(
        withViewer(viewer, (named, proof) => lxnsService.fetchPlayerScores(named, proof)),
      )
      yield* Effect.sync(() =>
        Sentry.metrics.distribution('lxns_fetch.duration', Duration.toMillis(duration), {
          unit: 'millisecond',
        }),
      )
      const scores = rawScores.map((s) => ({
        id: s.id,
        songName: s.song_name,
        level: s.level,
        levelIndex: s.level_index,
        achievements: s.achievements,
        fc: s.fc,
        fs: s.fs,
        type: s.type,
        dxScore: s.dx_score,
      }))
      yield* Effect.sync(() => Sentry.metrics.distribution('lxns_fetch.scores', scores.length, { unit: 'none' }))
      return { scores, count: scores.length }
    }),
  ),
  disconnect: os.lxns.disconnect.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      yield* withViewer(viewer, (named, proof) => lxnsService.disconnect(named, proof))
      return { success: true }
    }),
  ),
}

const mapUpstreamImportError = (error: {
  readonly message: string
  readonly reason?: string
  readonly retryAfter?: number
}) => {
  const reason = error.reason ?? 'upstream_error'
  const data = {
    reason,
    ...(error.retryAfter !== undefined ? { retryAfter: error.retryAfter } : {}),
  }
  switch (reason) {
    case 'not_configured':
      return new ORPCError('SERVICE_UNAVAILABLE', { message: error.message, data })
    case 'not_connected':
      return new ORPCError('PRECONDITION_FAILED', { message: error.message, data })
    case 'connection_expired':
      return new ORPCError('UNAUTHORIZED', { message: error.message, data })
    case 'not_public':
      return new ORPCError('FORBIDDEN', { message: error.message, data })
    case 'not_found':
      return new ORPCError('NOT_FOUND', { message: error.message, data })
    case 'invalid_handle':
      return new ORPCError('BAD_REQUEST', { message: error.message, data })
    case 'rate_limited':
      return new ORPCError('TOO_MANY_REQUESTS', { message: error.message, data })
    default:
      return new ORPCError('BAD_GATEWAY', { message: error.message, data })
  }
}

const catchOAuthStateErrors = <A, E, R>(
  effect: Effect.Effect<A, E | UpstreamOAuthStateInvalid | UpstreamOAuthStateMismatch, R>,
) =>
  effect.pipe(
    Effect.catchIf(
      (error): error is UpstreamOAuthStateInvalid => error instanceof UpstreamOAuthStateInvalid,
      (error) =>
        Effect.fail(new ORPCError('BAD_REQUEST', { message: error.message, data: { reason: 'invalid_state' } })),
    ),
    Effect.catchIf(
      (error): error is UpstreamOAuthStateMismatch => error instanceof UpstreamOAuthStateMismatch,
      (error) =>
        Effect.fail(
          error.signedIn
            ? new ORPCError('FORBIDDEN', { message: error.message, data: { reason: 'session_mismatch' } })
            : new ORPCError('UNAUTHORIZED', { message: error.message, data: { reason: 'not_signed_in' } }),
        ),
    ),
  )

const mapMaishiftError = (error: maishiftService.MaishiftError) => mapUpstreamImportError(error)

const withMaishiftErrors = <A, E extends maishiftService.MaishiftError, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError(mapMaishiftError))

const maishiftHandler = {
  authorize: os.maishift.authorize.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      const url = yield* withViewer(viewer, (named, proof) =>
        maishiftService.generateAuthorizationUrl(named, proof),
      ).pipe(Effect.catchTag('MaishiftError', (error) => Effect.fail(mapMaishiftError(error))))
      return { url }
    }),
  ),
  complete: os.maishift.complete.handler(
    handlerGen(function* ({ input, context }) {
      const viewer = context.viewer
      yield* (
        viewer
          ? withViewer(viewer, (named, proof) =>
              maishiftService.completeAuthorization(named, proof, input.code, input.state),
            )
          : maishiftService.discardAuthorization(input.code, input.state)
      ).pipe(
        Effect.catchTag('UpstreamOAuthStateInvalid', (error) =>
          Effect.fail(new ORPCError('BAD_REQUEST', { message: error.message, data: { reason: 'invalid_state' } })),
        ),
        Effect.catchTag('UpstreamOAuthStateMismatch', (error) =>
          Effect.fail(
            error.signedIn
              ? new ORPCError('FORBIDDEN', { message: error.message, data: { reason: 'session_mismatch' } })
              : new ORPCError('UNAUTHORIZED', { message: error.message, data: { reason: 'not_signed_in' } }),
          ),
        ),
        Effect.catchTag('MaishiftError', (error) => Effect.fail(mapMaishiftError(error))),
      )
      return { success: true as const }
    }),
  ),
  status: os.maishift.status.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      return yield* withViewer(viewer, (named, proof) => maishiftService.getConnectionStatus(named, proof))
    }),
  ),
  start: os.maishift.start.handler(
    handlerGen(function* ({ context, input }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      const payload = yield* withViewer(viewer, (named, proof) =>
        maishiftService.fetchMyRecords(named, proof, input.region),
      ).pipe(Effect.catchTag('MaishiftError', (error) => Effect.fail(mapMaishiftError(error))))
      return {
        handle: payload.handle,
        region: payload.region,
        syncedAt: payload.syncedAt,
        records: [...payload.records],
        best: { new: [...payload.best.new], old: [...payload.best.old] },
        songs: [...payload.songs],
      }
    }),
  ),
  disconnect: os.maishift.disconnect.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      yield* withViewer(viewer, (named, proof) => maishiftService.disconnect(named, proof))
      return { success: true }
    }),
  ),
  publicRecords: os.maishift.publicRecords.handler(
    handlerGen(function* ({ input }) {
      const payload = yield* withMaishiftErrors(maishiftService.fetchPublicRecords(input.handle, input.region))
      return {
        handle: payload.handle,
        region: payload.region,
        syncedAt: payload.syncedAt,
        records: [...payload.records],
        best: { new: [...payload.best.new], old: [...payload.best.old] },
        songs: [...payload.songs],
      }
    }),
  ),
}

const divingFishHandler = {
  authorize: os.divingFish.authorize.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      const url = yield* withViewer(viewer, (named, proof) =>
        divingFishService.generateAuthorizationUrl(named, proof),
      ).pipe(Effect.catchTag('DivingFishError', (error) => Effect.fail(mapUpstreamImportError(error))))
      return { url }
    }),
  ),
  complete: os.divingFish.complete.handler(
    handlerGen(function* ({ input, context }) {
      const viewer = context.viewer
      yield* catchOAuthStateErrors(
        viewer
          ? withViewer(viewer, (named, proof) =>
              divingFishService.completeAuthorization(named, proof, input.code, input.state),
            )
          : divingFishService.discardAuthorization(input.code, input.state),
      ).pipe(Effect.catchTag('DivingFishError', (error) => Effect.fail(mapUpstreamImportError(error))))
      return { success: true as const }
    }),
  ),
  status: os.divingFish.status.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      return yield* withViewer(viewer, (named, proof) => divingFishService.getConnectionStatus(named, proof))
    }),
  ),
  start: os.divingFish.start.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      const payload = yield* withViewer(viewer, (named, proof) => divingFishService.fetchMyRecords(named, proof)).pipe(
        Effect.catchTag('DivingFishError', (error) => Effect.fail(mapUpstreamImportError(error))),
      )
      const parsedRecords = payload.records.flatMap((row) => {
        const parsed = divingFishService.DivingFishRecordSchema.safeParse(row)
        return parsed.success ? [parsed.data] : []
      })
      const parseChartsList = (items: ReadonlyArray<unknown>) =>
        items.flatMap((row) => {
          const parsed = divingFishService.DivingFishRecordSchema.safeParse(row)
          return parsed.success ? [parsed.data] : []
        })
      return {
        username: payload.username,
        nickname: payload.nickname,
        rating: payload.rating,
        additional_rating: payload.additional_rating,
        plate: payload.plate,
        records: parsedRecords,
        charts: payload.charts
          ? {
              dx: parseChartsList(payload.charts.dx),
              sd: parseChartsList(payload.charts.sd),
            }
          : null,
      }
    }),
  ),
  disconnect: os.divingFish.disconnect.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      yield* withViewer(viewer, (named, proof) => divingFishService.disconnect(named, proof))
      return { success: true }
    }),
  ),
}

const toKamaitachiResponse = (payload: kamaitachiService.KamaitachiRecordsPayload) => ({
  userId: payload.userId,
  username: payload.username,
  pbs: [...payload.pbs],
  charts: [...payload.charts],
  songs: [...payload.songs],
})

const kamaitachiHandler = {
  authorize: os.kamaitachi.authorize.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      const url = yield* withViewer(viewer, (named, proof) =>
        kamaitachiService.generateAuthorizationUrl(named, proof),
      ).pipe(Effect.catchTag('KamaitachiError', (error) => Effect.fail(mapUpstreamImportError(error))))
      return { url }
    }),
  ),
  complete: os.kamaitachi.complete.handler(
    handlerGen(function* ({ input, context }) {
      const viewer = context.viewer
      yield* catchOAuthStateErrors(
        viewer
          ? withViewer(viewer, (named, proof) =>
              kamaitachiService.completeAuthorization(named, proof, input.code, input.state),
            )
          : kamaitachiService.discardAuthorization(input.code, input.state),
      ).pipe(Effect.catchTag('KamaitachiError', (error) => Effect.fail(mapUpstreamImportError(error))))
      return { success: true as const }
    }),
  ),
  status: os.kamaitachi.status.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      return yield* withViewer(viewer, (named, proof) => kamaitachiService.getConnectionStatus(named, proof))
    }),
  ),
  start: os.kamaitachi.start.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      const payload = yield* withViewer(viewer, (named, proof) => kamaitachiService.fetchMyRecords(named, proof)).pipe(
        Effect.catchTag('KamaitachiError', (error) => Effect.fail(mapUpstreamImportError(error))),
      )
      return toKamaitachiResponse(payload)
    }),
  ),
  disconnect: os.kamaitachi.disconnect.handler(
    handlerGen(function* ({ context }) {
      const viewer = context.viewer
      if (!viewer) return yield* new UnauthorizedError()
      yield* withViewer(viewer, (named, proof) => kamaitachiService.disconnect(named, proof))
      return { success: true }
    }),
  ),
  publicRecords: os.kamaitachi.publicRecords.handler(
    handlerGen(function* ({ input }) {
      const payload = yield* kamaitachiService
        .fetchPublicRecords(input.user)
        .pipe(Effect.mapError(mapUpstreamImportError))
      return toKamaitachiResponse(payload)
    }),
  ),
}

const announcementsHandler = {
  list: os.announcements.list.handler(
    handlerGen(function* () {
      return yield* listPublicAnnouncements()
    }),
  ),
}

const appUpdateHandler = {
  get: os.appUpdate.get.handler(
    handlerGen(function* ({ input }) {
      return yield* getAppUpdatePolicy(input.platform)
    }),
  ),
}

const walletHandler = {
  playerCardStatus: os.wallet.playerCardStatus.handler(
    handlerGen(function* () {
      return { available: yield* (yield* WalletCards).available }
    }),
  ),
  signPlayerCard: os.wallet.signPlayerCard.handler(
    handlerGen(function* ({ input, context }) {
      const retryAfter = walletCardRateLimit.take(clientKey(context.reqHeaders ?? new Headers()))
      if (retryAfter > 0) {
        context.resHeaders?.set('Retry-After', String(retryAfter))
        return yield* Effect.fail(new ORPCError('TOO_MANY_REQUESTS', { message: 'Too many cards, try again later' }))
      }
      const cards = yield* WalletCards
      const pass = yield* cards
        .signPlayerCard(input)
        .pipe(
          Effect.catchTag('WalletUnavailable', (cause) =>
            Effect.fail(new ORPCError('SERVICE_UNAVAILABLE', { message: 'The Wallet card is not available', cause })),
          ),
        )
      return { pass: Buffer.from(pass).toString('base64') }
    }),
  ),
}
const dailyPuzzleHandler = {
  today: os.dailyPuzzle.today.handler(
    handlerGen(function* () {
      return dailyPuzzleToday(yield* Clock.currentTimeMillis)
    }),
  ),
  guess: os.dailyPuzzle.guess.handler(
    handlerGen(function* ({ input }) {
      const { secret } = (yield* AppConfig).auth
      const songPuzzle = getDailyPuzzle(secret)
      const catalogSource = yield* McpCatalogSource
      const catalog = yield* catalogSource.current.pipe(
        Effect.mapError(
          (cause) => new ORPCError('SERVICE_UNAVAILABLE', { message: 'The song catalog is still loading', cause }),
        ),
      )
      const songs = catalog.document.songs as unknown as Song[]
      const result = songPuzzle.guess(
        {
          catalogRunId: catalog.catalogRunId,
          songs,
          getSong: (songId) => catalog.songsById.get(songId)?.song as Song | undefined,
        },
        input,
        yield* Clock.currentTimeMillis,
      )
      switch (result.kind) {
        case 'ok':
          return result.output
        case 'not-open':
          return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'This puzzle has not started yet' }))
        case 'unknown-song':
          return yield* Effect.fail(new ORPCError('BAD_REQUEST', { message: 'No song can be guessed with this ID' }))
        case 'no-answer':
          return yield* Effect.fail(new ORPCError('SERVICE_UNAVAILABLE', { message: 'This puzzle has no answer' }))
      }
    }),
  ),
}

const chartPuzzleHandler = {
  today: os.chartPuzzle.today.handler(
    handlerGen(function* ({ context }) {
      context.resHeaders?.set('Cache-Control', 'no-store')
      const appConfig = yield* AppConfig
      if (!appConfig.chartPuzzle.enabled) {
        return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'Chart puzzle is not enabled' }))
      }
      return chartPuzzleToday(yield* Clock.currentTimeMillis)
    }),
  ),
  guess: os.chartPuzzle.guess.handler(
    handlerGen(function* ({ input, context }) {
      context.resHeaders?.set('Cache-Control', 'no-store')
      const appConfig = yield* AppConfig
      if (!appConfig.chartPuzzle.enabled) {
        return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'Chart puzzle is not enabled' }))
      }
      const nowMs = yield* Clock.currentTimeMillis
      if (input.number > dailyPuzzleNumberAt(nowMs)) {
        return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'This puzzle has not started yet' }))
      }
      const runtime = getChartPuzzleRuntime(appConfig.auth.secret, appConfig.chartPuzzle)
      const loaded = yield* Effect.tryPromise({
        try: () => runtime.loadPool(),
        catch: (cause) =>
          new ORPCError('SERVICE_UNAVAILABLE', { message: 'The chart puzzle pool is unavailable', cause }),
      })
      const catalogSource = yield* McpCatalogSource
      const catalog = yield* catalogSource.current.pipe(
        Effect.mapError(
          (cause) => new ORPCError('SERVICE_UNAVAILABLE', { message: 'The song catalog is still loading', cause }),
        ),
      )
      const songs = catalog.document.songs as unknown as Song[]
      const result = runtime.puzzle.guess(
        {
          catalogRunId: catalog.catalogRunId,
          songs,
          getSong: (songId) => catalog.songsById.get(songId)?.song as Song | undefined,
        },
        loaded.pool,
        input,
        nowMs,
      )
      switch (result.kind) {
        case 'ok':
          return result.output
        case 'not-open':
          return yield* Effect.fail(new ORPCError('NOT_FOUND', { message: 'This puzzle has not started yet' }))
        case 'unknown-song':
          return yield* Effect.fail(new ORPCError('BAD_REQUEST', { message: 'No song can be guessed with this ID' }))
        case 'no-answer':
          return yield* Effect.fail(new ORPCError('SERVICE_UNAVAILABLE', { message: 'This puzzle has no answer' }))
      }
    }),
  ),
}

const featuresHandler = {
  // Checks X-DXRating-Expected-User when sent: the web caches the answer under that account (gekichumai/meta#103)
  get: os.features.get
    .use(requireSession)
    .use(requireExpectedUser)
    .handler(
      handlerGen(function* ({ context }) {
        const featureFlags = yield* FeatureFlags
        return yield* featureFlags.features(context.user.id)
      }),
    ),
  optInCloudSave: os.features.optInCloudSave.use(requireSession).handler(
    handlerGen(function* ({ context, input }) {
      const featureFlags = yield* FeatureFlags
      // The consent is the account's that gave it: bound like a cloud save write (§10), checked after the phase so
      // outside the opt-in phase the route stays a 404
      const expectedUserId = context.reqHeaders?.get(CLOUD_SAVE_EXPECTED_USER_HEADER) ?? null
      return yield* featureFlags.optInCloudSave(context.user.id, input.consentVersion, expectedUserId).pipe(
        Effect.catchTag('CloudSaveOptInError', (error: CloudSaveOptInError) =>
          Effect.fail(
            error.reason === 'unavailable'
              ? // Outside the opt-in phase the route does not exist.
                new ORPCError('NOT_FOUND')
              : error.reason === 'disabled'
                ? new ORPCError('FORBIDDEN', { message: 'Cloud save is disabled for this account' })
                : (expectedUserFailure(expectedUserId, context.user.id, true) ?? new ORPCError('CONFLICT')),
          ),
        ),
      )
    }),
  ),
}

/** Which way the caller voted: bound to the account it is for, and answered with the private cache headers of `/me` */
const tagVotesHandler = {
  mine: os.tagVotes.mine
    .use(requireSession)
    .use(requireExpectedUser)
    .handler(
      handlerGen(function* ({ input, context }) {
        const database = yield* Database
        const groups = yield* findTagSongGroups(input.tagSongIds)
        const groupIds = [...groups.values()].flatMap((group) => group.ids)
        if (groupIds.length === 0) return {}

        const votes = yield* database.query('Tags.userVotes', (db) =>
          db
            .select({ tag_song_id: tagSongVotes.tag_song_id, value: tagSongVotes.value })
            .from(tagSongVotes)
            .where(and(eq(tagSongVotes.user_id, context.user.id), inArray(tagSongVotes.tag_song_id, groupIds)))
            .orderBy(desc(tagSongVotes.id)),
        )

        // Keyed by the id the caller asked about; a vote on any row of that
        // association counts, with the most recent winning.
        const result: Record<string, number> = {}
        for (const [requestedId, group] of groups) {
          const vote = votes.find((candidate) => group.ids.includes(candidate.tag_song_id))
          if (vote) result[String(requestedId)] = vote.value
        }
        return result
      }),
    ),
}

/**
 * The Security screens' device list. Better Auth's own `list-sessions` answers only a fresh session (signed in during
 * the last `session.freshAge`, one day by default) because it returns every session's token. This list leaves the
 * tokens out, so any signed-in session may read it. Signing a device out by its `id` (scoped to the caller) needs a
 * fresh session, by the same `freshAge` rule, so an old or stolen cookie can't sign the owner's other devices out.
 */
const sessionsHandler = {
  list: os.sessions.list
    .use(requireSession)
    .use(requireExpectedUser)
    .handler(
      handlerGen(function* ({ context }) {
        const database = yield* Database
        const rows = yield* database.query('Sessions.list', (db) =>
          db
            .select({
              id: authSchema.session.id,
              createdAt: authSchema.session.createdAt,
              updatedAt: authSchema.session.updatedAt,
              expiresAt: authSchema.session.expiresAt,
              ipAddress: authSchema.session.ipAddress,
              userAgent: authSchema.session.userAgent,
            })
            .from(authSchema.session)
            .where(and(eq(authSchema.session.userId, context.user.id), gte(authSchema.session.expiresAt, new Date())))
            .orderBy(desc(authSchema.session.updatedAt)),
        )
        return {
          sessions: rows.map((row) => ({
            ...row,
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
            expiresAt: row.expiresAt.toISOString(),
          })),
        }
      }),
    ),
  // The iOS Security screen signs a device out without X-DXRating-Expected-User; one that names another account is
  // still refused
  revoke: os.sessions.revoke
    .use(requireSession)
    .use(checkExpectedUserWhenSent)
    .handler(
      handlerGen(function* ({ context, input }) {
        const auth = yield* Authentication
        const freshAge = yield* auth.freshAge
        // Better Auth's `freshSessionMiddleware`: fresh while `now - createdAt < freshAge`; a freshAge of 0 turns it off.
        if (freshAge !== 0) {
          const createdAt = context.sessionCreatedAt?.getTime()
          if (createdAt === undefined || Date.now() - createdAt >= freshAge * 1000) {
            return yield* Effect.fail(
              new ORPCError('FORBIDDEN', { message: 'Session is not fresh', data: { reason: 'SESSION_NOT_FRESH' } }),
            )
          }
        }
        const database = yield* Database
        // The same row Better Auth's `revoke-session` deletes (no secondary storage or cookie cache is configured),
        // found by id instead of token and only among the caller's own sessions.
        const deleted = yield* database.query('Sessions.revoke', (db) =>
          db
            .delete(authSchema.session)
            .where(and(eq(authSchema.session.id, input.id), eq(authSchema.session.userId, context.user.id)))
            .returning({ id: authSchema.session.id }),
        )
        return { revoked: deleted.length > 0 }
      }),
    ),
}

const tokensHandler = {
  list: os.tokens.list
    .use(requireSession)
    .use(requireExpectedUser)
    .handler(
      handlerGen(function* ({ context }) {
        const database = yield* Database
        return { tokens: yield* listPersonalAccessTokens(database, context.user.id) }
      }),
    ),
  create: os.tokens.create
    .use(requireSession)
    .use(requireExpectedUser)
    .handler(
      handlerGen(function* ({ context, input }) {
        const database = yield* Database
        const featureFlags = yield* FeatureFlags
        return yield* createPersonalAccessToken(database, featureFlags, context.user.id, input).pipe(
          Effect.catchTag('PatCloudSaveUnavailable', () =>
            Effect.fail(
              new ORPCError('FORBIDDEN', {
                message: 'Personal access tokens require Cloud Save access, which is not available for this account.',
                data: { code: 'cloud_save_disabled' },
              }),
            ),
          ),
          Effect.catchTag('PatPinnedSaveNotFound', (error: PatPinnedSaveNotFound) =>
            Effect.fail(new ORPCError('NOT_FOUND', { message: `Pinned save '${error.saveId}' was not found.` })),
          ),
        )
      }),
    ),
  revoke: os.tokens.revoke
    .use(requireSession)
    .use(requireExpectedUser)
    .handler(
      handlerGen(function* ({ context, input }) {
        const database = yield* Database
        return yield* revokePersonalAccessToken(database, context.user.id, input.id)
      }),
    ),
}

const oauthHandler = {
  authorizePreview: os.oauth.authorizePreview
    .use(requireSession)
    .use(requireExpectedUser)
    .handler(
      handlerGen(function* ({ context, input }) {
        const database = yield* Database
        const featureFlags = yield* FeatureFlags
        const reqOrigin = requestOriginFromHeaders(context.reqHeaders)
        return yield* authorizePreview(database, featureFlags, context.user.id, input, [reqOrigin]).pipe(
          Effect.catchTag('OAuthProtocolError', (error: OAuthProtocolError) =>
            Effect.fail(
              new ORPCError('BAD_REQUEST', {
                message: error.errorDescription,
                data: { code: error.error, oauthError: error.error },
              }),
            ),
          ),
        )
      }),
    ),
  authorizeDecision: os.oauth.authorizeDecision
    .use(requireSession)
    .use(requireExpectedUser)
    .handler(
      handlerGen(function* ({ context, input }) {
        const database = yield* Database
        const featureFlags = yield* FeatureFlags
        const reqOrigin = requestOriginFromHeaders(context.reqHeaders)
        return yield* authorizeDecision(database, featureFlags, context.user.id, input, [reqOrigin]).pipe(
          Effect.catchTag('OAuthProtocolError', (error: OAuthProtocolError) =>
            Effect.fail(
              new ORPCError('BAD_REQUEST', {
                message: error.errorDescription,
                data: { code: error.error, oauthError: error.error },
              }),
            ),
          ),
          Effect.catchTag('OAuthCloudSaveDisabledError', (_error: OAuthCloudSaveDisabledError) =>
            Effect.fail(
              new ORPCError('FORBIDDEN', {
                message: 'OAuth agent access requires Cloud Save access, which is not available for this account.',
                data: { code: 'cloud_save_disabled' },
              }),
            ),
          ),
          Effect.catchTag('OAuthPinnedSaveNotFoundError', (error: OAuthPinnedSaveNotFoundError) =>
            Effect.fail(new ORPCError('NOT_FOUND', { message: `Pinned save '${error.saveId}' was not found.` })),
          ),
        )
      }),
    ),
  listGrants: os.oauth.listGrants
    .use(requireSession)
    .use(requireExpectedUser)
    .handler(
      handlerGen(function* ({ context }) {
        const database = yield* Database
        return { grants: yield* listOAuthGrants(database, context.user.id) }
      }),
    ),
  revokeGrant: os.oauth.revokeGrant
    .use(requireSession)
    .use(requireExpectedUser)
    .handler(
      handlerGen(function* ({ context, input }) {
        const database = yield* Database
        return yield* revokeOAuthGrant(database, context.user.id, input.id)
      }),
    ),
}

const TOOL_STATUS_TO_ORPC = {
  400: 'BAD_REQUEST',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE_CONTENT',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_SERVER_ERROR',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
} as const

function toAgentOrpcError<E>(
  error: E,
  resHeaders?: Headers,
): Exclude<E, AgentAuthError | AgentSaveError | AgentToolError> | ORPCError<string, unknown> {
  if (error instanceof AgentAuthError) {
    if (error.code === 'insufficient_scope') {
      resHeaders?.set(
        'WWW-Authenticate',
        `Bearer realm="dxrating", error="insufficient_scope", scope="${error.requiredScope ?? ''}"`,
      )
      return new ORPCError('FORBIDDEN', {
        message: error.message,
        data: { code: error.code, requiredScope: error.requiredScope },
      })
    }
    if (error.code === 'cloud_save_disabled') {
      return new ORPCError('FORBIDDEN', { message: error.message, data: { code: error.code } })
    }
    resHeaders?.set('WWW-Authenticate', 'Bearer realm="dxrating", error="invalid_token"')
    return new ORPCError('UNAUTHORIZED', { message: error.message, data: { code: error.code } })
  }
  if (error instanceof AgentSaveError) {
    switch (error.code) {
      case 'pinned_save_mismatch':
        return new ORPCError('FORBIDDEN', { message: error.message, data: { code: error.code } })
      case 'save_not_found':
      case 'no_saves':
        return new ORPCError('NOT_FOUND', { message: error.message, data: { code: error.code } })
      case 'ambiguous_save':
        return new ORPCError('CONFLICT', {
          message: error.message,
          data: { code: error.code, candidates: error.candidates },
        })
    }
  }
  if (error instanceof AgentToolError) {
    if (error.retryAfterSeconds !== undefined) {
      resHeaders?.set('Retry-After', String(error.retryAfterSeconds))
    }
    return new ORPCError(TOOL_STATUS_TO_ORPC[error.status], {
      message: error.message,
      data: {
        code: error.code,
        ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
        ...error.data,
      },
    })
  }
  return error as Exclude<E, AgentAuthError | AgentSaveError | AgentToolError>
}

const resolveAgent = handlerGen(function* ({
  context,
}: ProcedureHandlerOptions<ApiContext, unknown, ORPCErrorConstructorMap<Record<never, never>>>) {
  const authHeader = context.reqHeaders?.get('authorization')
  if (!authHeader) {
    context.resHeaders?.set('WWW-Authenticate', 'Bearer realm="dxrating"')
    return yield* Effect.fail(
      new ORPCError('UNAUTHORIZED', {
        message: 'Missing Authorization Bearer token.',
        data: { code: 'missing_token' },
      }),
    )
  }
  const bearer = parseBearerToken(authHeader)
  if (!bearer) {
    context.resHeaders?.set('WWW-Authenticate', 'Bearer realm="dxrating", error="invalid_token"')
    return yield* Effect.fail(
      new ORPCError('UNAUTHORIZED', { message: 'Invalid Authorization header.', data: { code: 'invalid_token' } }),
    )
  }
  return yield* authenticateAgentBearer(bearer, 'me').pipe(
    Effect.mapError((err) => toAgentOrpcError(err, context.resHeaders)),
  )
})

const requireAgent = os.$context<ApiContext>().middleware(async (options, input) => {
  const agent: AuthenticatedAgent = await resolveAgent({ ...options, input }, input)
  return options.next({ context: { agent } })
})

const meProcedure = os.me.use(requireAgent)

const withAgentErrors = <A, E, R>(resHeaders: Headers | undefined, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError((err) => toAgentOrpcError(err, resHeaders)))

const meHandler = {
  saves: meProcedure.saves.handler(
    handlerGen(function* ({ context }) {
      return yield* withAgentErrors(context.resHeaders, listMySaves(context.agent))
    }),
  ),
  best50: meProcedure.best50.handler(
    handlerGen(function* ({ context, input }) {
      return yield* withAgentErrors(context.resHeaders, getMyBest50(context.agent, input))
    }),
  ),
  records: meProcedure.records.handler(
    handlerGen(function* ({ context, input }) {
      return yield* withAgentErrors(context.resHeaders, listMyRecords(context.agent, input))
    }),
  ),
  plates: meProcedure.plates.handler(
    handlerGen(function* ({ context, input }) {
      return yield* withAgentErrors(context.resHeaders, getMyPlateProgress(context.agent, input))
    }),
  ),
  recommendations: meProcedure.recommendations.handler(
    handlerGen(function* ({ context, input }) {
      return yield* withAgentErrors(context.resHeaders, getMyRecommendations(context.agent, input))
    }),
  ),
  snapshots: meProcedure.snapshots.handler(
    handlerGen(function* ({ context, input }) {
      return yield* withAgentErrors(context.resHeaders, listMyRatingSnapshots(context.agent, input))
    }),
  ),
  playlogs: meProcedure.playlogs.handler(
    handlerGen(function* ({ context, input }) {
      return yield* withAgentErrors(context.resHeaders, listMyPlaylogs(context.agent, input))
    }),
  ),
  triggerImport: meProcedure.triggerImport.handler(
    handlerGen(function* ({ context, input }) {
      return yield* withAgentErrors(context.resHeaders, triggerMyImport(context.agent, input))
    }),
  ),
  recordScore: meProcedure.recordScore.handler(
    handlerGen(function* ({ context, input }) {
      return yield* withAgentErrors(context.resHeaders, recordMyScore(context.agent, input))
    }),
  ),
}

export const appRouter = os.router({
  announcements: announcementsHandler,
  appUpdate: appUpdateHandler,
  dailyPuzzle: dailyPuzzleHandler,
  chartPuzzle: chartPuzzleHandler,
  wallet: walletHandler,
  tags: tagsHandler,
  comments: commentsHandler,
  aliases: aliasesHandler,
  analytics: analyticsHandler,
  arcades: arcadesHandler,
  chartOgImage: chartOgImageHandler,
  songOgImage: songOgImageHandler,
  maimai: maimaiHandler,
  maimaiNet: maimaiNetHandler,
  lxns: lxnsHandler,
  maishift: maishiftHandler,
  divingFish: divingFishHandler,
  kamaitachi: kamaitachiHandler,
  features: featuresHandler,
  cloudSave: cloudSaveHandler,
  sessions: sessionsHandler,
  tagVotes: tagVotesHandler,
  tokens: tokensHandler,
  oauth: oauthHandler,
  me: meHandler,
})