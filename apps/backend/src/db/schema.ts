import {
  pgTable,
  text,
  timestamp,
  bigserial,
  bigint,
  type AnyPgColumn,
  jsonb,
  primaryKey,
  pgSchema,
  boolean,
  doublePrecision,
  integer,
  smallint,
  index,
  unique,
  check,
  foreignKey,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { relations } from 'drizzle-orm/_relations'
import { user } from './auth-schema'

// --- Application Tables ---

export const tagGroups = pgTable('tag_groups', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  created_at: timestamp('created_at').defaultNow().notNull(),
  localized_name: jsonb('localized_name').$type<Record<string, string>>().notNull(),
  color: text('color').notNull(),
})

export const tags = pgTable('tags', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  created_at: timestamp('created_at').defaultNow().notNull(),
  created_by: text('created_by')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  localized_name: jsonb('localized_name').$type<Record<string, string>>().notNull(),
  localized_description: jsonb('localized_description').$type<Record<string, string>>().notNull(),
  group_id: bigint('group_id', { mode: 'number' }).references(() => tagGroups.id),
})

export const tagSongs = pgTable('tag_songs', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  created_at: timestamp('created_at').defaultNow().notNull(),
  tag_id: bigint('tag_id', { mode: 'number' })
    .references(() => tags.id, { onDelete: 'cascade' })
    .notNull(),
  song_id: text('song_id').notNull(),
  sheet_type: text('sheet_type').notNull(),
  sheet_difficulty: text('sheet_difficulty').notNull(),
  created_by: text('created_by')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
})

export const tagSongVotes = pgTable(
  'tag_song_votes',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    created_at: timestamp('created_at').defaultNow().notNull(),
    tag_song_id: bigint('tag_song_id', { mode: 'number' })
      .references(() => tagSongs.id, { onDelete: 'cascade' })
      .notNull(),
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    value: smallint('value').notNull(),
    updated_at: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    // Leads with tag_song_id, so it also serves lookups by association.
    unique('tag_song_votes_tag_song_id_user_id_unique').on(table.tag_song_id, table.user_id),
    check('tag_song_votes_value_check', sql`${table.value} in (-1, 1)`),
    // For "my votes" lookups and the user delete cascade.
    index('tag_song_votes_user_id_idx').on(table.user_id),
  ],
)

export const profiles = pgTable('profiles', {
  id: text('id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  created_at: timestamp('created_at').defaultNow().notNull(),
  display_name: text('display_name').notNull(),
})

export const comments = pgTable('comments', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  created_at: timestamp('created_at').defaultNow().notNull(),
  created_by: text('created_by')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  song_id: text('song_id').notNull(),
  sheet_type: text('sheet_type').notNull(),
  sheet_difficulty: text('sheet_difficulty').notNull(),
  parent_id: bigint('parent_id', { mode: 'number' }).references((): AnyPgColumn => comments.id, {
    onDelete: 'set null',
  }),
  content: text('content').notNull(),
  removed_at: timestamp('removed_at'),
})

export const commentReports = pgTable(
  'comment_reports',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    reporter_id: text('reporter_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    comment_id: bigint('comment_id', { mode: 'number' })
      .notNull()
      .references(() => comments.id, { onDelete: 'cascade' }),
    action: text('action', { enum: ['report', 'block'] }).notNull(),
    created_at: timestamp('created_at').defaultNow().notNull(),
    resolved_at: timestamp('resolved_at'),
  },
  (table) => [
    unique('comment_reports_viewer_comment_action').on(table.reporter_id, table.comment_id, table.action),
    index('comment_reports_unresolved').on(table.resolved_at),
  ],
)

export const userBlocks = pgTable(
  'user_blocks',
  {
    blocker_id: text('blocker_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    blocked_id: text('blocked_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    created_at: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.blocker_id, table.blocked_id] }),
    check('user_blocks_not_self', sql`${table.blocker_id} <> ${table.blocked_id}`),
  ],
)

export const songAliases = pgTable('song_aliases', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  created_at: timestamp('created_at').defaultNow().notNull(),
  song_id: text('song_id').notNull(),
  name: text('name').notNull(),
  created_by: text('created_by').references(() => user.id, { onDelete: 'cascade' }),
})

// --- LXNS OAuth Tables ---

export const lxnsOauthStates = pgTable('lxns_oauth_states', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  state: text('state').notNull().unique(),
  user_id: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  created_at: timestamp('created_at').defaultNow().notNull(),
})

export const lxnsOauthTokens = pgTable('lxns_oauth_tokens', {
  user_id: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  access_token: text('access_token').notNull(),
  refresh_token: text('refresh_token').notNull(),
  expires_at: timestamp('expires_at').notNull(),
  scope: text('scope').notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
  updated_at: timestamp('updated_at').defaultNow().notNull(),
})

// --- maishift OAuth Tables ---

export const maishiftOauthStates = pgTable('maishift_oauth_states', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  state: text('state').notNull().unique(),
  user_id: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  code_verifier: text('code_verifier').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

export const maishiftOauthTokens = pgTable('maishift_oauth_tokens', {
  user_id: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  access_token: text('access_token').notNull(),
  refresh_token: text('refresh_token').notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  scope: text('scope').notNull(),
  handle: text('handle'),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

// --- Diving-Fish OAuth Tables ---

export const divingFishOauthStates = pgTable('diving_fish_oauth_states', {
  state: text('state').primaryKey(),
  user_id: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  code_verifier: text('code_verifier').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

export const divingFishOauthTokens = pgTable('diving_fish_oauth_tokens', {
  user_id: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  access_token: text('access_token').notNull(),
  refresh_token: text('refresh_token').notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  scope: text('scope').notNull(),
  df_username: text('df_username'),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

// --- Kamaitachi OAuth Tables ---

export const kamaitachiOauthStates = pgTable('kamaitachi_oauth_states', {
  state: text('state').primaryKey(),
  user_id: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

export const kamaitachiOauthTokens = pgTable('kamaitachi_oauth_tokens', {
  user_id: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  access_token: text('access_token').notNull(),
  tachi_user_id: text('tachi_user_id').notNull(),
  tachi_username: text('tachi_username'),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

// --- Feature Flags ---

// Per-user overrides of the cloud save rollout. `CLOUD_SAVE_MODE=off` still
// overrides every row; see src/services/feature-flags.ts for the precedence.
export const featureFlagOverrides = pgTable(
  'feature_flag_overrides',
  {
    // 'cloud_save' | 'server_imports'; text rather than an enum so flags can be added without ALTER TYPE.
    flag: text('flag').notNull(),
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull(),
    source: text('source').notNull(),
    // The privacy terms version the user agreed to when opting in.
    consent_version: text('consent_version'),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.flag, table.user_id] }),
    index('feature_flag_overrides_user_idx').on(table.user_id),
    check('feature_flag_overrides_source_check', sql`${table.source} in ('admin', 'opt_in')`),
  ],
)

// --- Cloud Save ---
//
// Design: gekichumai/meta docs-zh/design/cloud-save.md §4.2. Every enumeration
// is text + CHECK rather than pgEnum: source lists grow and ALTER TYPE cannot
// be rolled back. Every table cascades from "user" so account deletion
// removes all of it. Rollback notes: apps/backend/CLAUDE.md.

const timestamptz = (name: string) => timestamp(name, { withTimezone: true })

export const scoreSaves = pgTable(
  'score_saves',
  {
    id: text('id').primaryKey(), // 'dsav_' + nanoid
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    region: text('region').notNull(),
    game_version: text('game_version'), // NULL follows the client
    client_profile_key: text('client_profile_key'), // iOS profileID or 'web-local'
    revision: bigint('revision', { mode: 'number' }).notNull().default(0),
    playlog_revision: bigint('playlog_revision', { mode: 'number' }).notNull().default(0),
    tombstone_horizon: bigint('tombstone_horizon', { mode: 'number' }).notNull().default(0),
    record_count: integer('record_count').notNull().default(0),
    created_at: timestamptz('created_at').defaultNow().notNull(),
    updated_at: timestamptz('updated_at').defaultNow().notNull(),
    deleted_at: timestamptz('deleted_at'), // soft delete
  },
  (table) => [
    check('score_saves_name_check', sql`char_length(${table.name}) BETWEEN 1 AND 64`),
    check('score_saves_region_check', sql`${table.region} IN ('jp', 'intl', 'cn', '_generic')`),
    index('score_saves_user_idx')
      .on(table.user_id)
      .where(sql`${table.deleted_at} IS NULL`),
    uniqueIndex('score_saves_user_profile_key')
      .on(table.user_id, table.client_profile_key)
      .where(sql`${table.deleted_at} IS NULL AND ${table.client_profile_key} IS NOT NULL`),
  ],
)

export const scoreImportJobs = pgTable(
  'score_import_jobs',
  {
    id: text('id').primaryKey(), // 'dimp_' + nanoid
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    save_id: text('save_id')
      .notNull()
      .references(() => scoreSaves.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    fetched_by: text('fetched_by').notNull(),
    // Friend code, LXNS friend code, Diving-Fish username or QQ; client jobs store the claimed value.
    source_account_id: text('source_account_id'),
    source_account_kind: text('source_account_kind'),
    trigger: text('trigger').notNull(),
    idempotency_key: text('idempotency_key').notNull(),
    status: text('status').notNull(),
    started_at: timestamptz('started_at').defaultNow().notNull(), // server clock
    fetched_at: timestamptz('fetched_at'), // server: upstream response complete; client: claimed
    finished_at: timestamptz('finished_at'),
    raw_payload_sha256: text('raw_payload_sha256'), // sha256 hex of canonical (key-sorted) JSON
    counts: jsonb('counts').$type<Record<string, number>>().notNull().default({}),
    error_code: text('error_code'),
  },
  (table) => [
    check(
      'score_import_jobs_source_check',
      sql`${table.source} IN ('maimai-net-jp', 'maimai-net-intl', 'lxns', 'diving-fish', 'maishift-jp', 'maishift-intl', 'kamaitachi', 'aqua-dx', 'mu-net', 'aqua-sqlite', 'dxrating-json', 'legacy-local')`,
    ),
    check('score_import_jobs_fetched_by_check', sql`${table.fetched_by} IN ('server', 'client')`),
    check(
      'score_import_jobs_source_account_kind_check',
      sql`${table.source_account_kind} IN ('friend_code', 'lxns_friend_code', 'df_username', 'df_qq', 'df_oauth', 'segaid_hash', 'claimed', 'maishift_handle', 'kamaitachi_user_id')`,
    ),
    check('score_import_jobs_trigger_check', sql`${table.trigger} IN ('user', 'auto', 'migration')`),
    check('score_import_jobs_status_check', sql`${table.status} IN ('running', 'succeeded', 'failed')`),
    unique('score_import_jobs_user_id_idempotency_key_key').on(table.user_id, table.idempotency_key),
    // Target of the composite foreign key from score_records.
    unique('score_import_jobs_id_fetched_by_key').on(table.id, table.fetched_by),
    index('score_import_jobs_save_idx').on(table.save_id, table.started_at.desc().nullsFirst()),
    // At most one running job per (save, source).
    uniqueIndex('score_import_jobs_one_running')
      .on(table.save_id, table.source)
      .where(sql`${table.status} = 'running'`),
  ],
)

export const scoreRecords = pgTable(
  'score_records',
  {
    save_id: text('save_id')
      .notNull()
      .references(() => scoreSaves.id, { onDelete: 'cascade' }),
    // Same pattern as isPublicSheetId in packages/maimai-domain/src/sheet-identity.ts.
    sheet_id: text('sheet_id').notNull(),
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    achievement: integer('achievement').notNull(), // 1/10000 %
    combo_flag: text('combo_flag'),
    sync_flag: text('sync_flag'),
    dx_score: integer('dx_score'),
    best50_bucket: text('best50_bucket'),
    provider_record_id: text('provider_record_id'),
    // Provenance of the value currently held.
    source: text('source').notNull(), // a job source, or 'manual'
    claimed_source: text('claimed_source'), // provider claimed by a client file; shown as claimed only
    fetched_by: text('fetched_by').notNull(),
    verification: text('verification').notNull(),
    entry_method: text('entry_method').notNull(),
    source_account_id: text('source_account_id'),
    import_job_id: text('import_job_id'),
    raw_payload_sha256: text('raw_payload_sha256'),
    fetched_at: timestamptz('fetched_at'),
    edited_from_job_id: text('edited_from_job_id'), // the import job a user edit replaced (audit)
    // Sync.
    revision: bigint('revision', { mode: 'number' }).notNull(),
    client_mutation_id: text('client_mutation_id'),
    value_changed_at: timestamptz('value_changed_at').defaultNow().notNull(), // server clock
    client_edited_at: timestamptz('client_edited_at'), // device-reported, display only
    deleted_at: timestamptz('deleted_at'), // tombstone; keeps the deleted value
  },
  (table) => [
    primaryKey({ columns: [table.save_id, table.sheet_id] }),
    // NO ACTION (the default) is safe when one statement cascades both sides, which holds
    // only if the job and the record share save_id (and so user_id). The FK does not
    // enforce that, so every write path must use a job from the record's own save;
    // otherwise deleting the job's save or user is blocked.
    foreignKey({
      name: 'score_records_import_job_id_fetched_by_fkey',
      columns: [table.import_job_id, table.fetched_by],
      foreignColumns: [scoreImportJobs.id, scoreImportJobs.fetched_by],
    }),
    check('score_records_sheet_id_check', sql`${table.sheet_id} ~ '^dsht_[23456789abcdefghjkmnpqrstvwxyz]{10}$'`),
    check('score_records_achievement_check', sql`${table.achievement} BETWEEN 0 AND 1010000`),
    check('score_records_combo_flag_check', sql`${table.combo_flag} IN ('fc', 'fcp', 'ap', 'app')`),
    check('score_records_sync_flag_check', sql`${table.sync_flag} IN ('fs', 'fsp', 'fsd', 'fsdp', 'sync')`),
    check('score_records_dx_score_check', sql`${table.dx_score} >= 0`),
    check('score_records_best50_bucket_check', sql`${table.best50_bucket} IN ('b15', 'b35')`),
    check('score_records_fetched_by_check', sql`${table.fetched_by} IN ('server', 'client')`),
    check(
      'score_records_verification_check',
      sql`${table.verification} IN ('verified', 'client_reported', 'user_edited')`,
    ),
    check(
      'score_records_entry_method_check',
      sql`${table.entry_method} IN ('import', 'typed', 'keypad', 'photo', 'file', 'migration')`,
    ),
    // Only a server job that fetched from the source can produce a verified record.
    check(
      'score_records_verified_check',
      sql`${table.verification} <> 'verified' OR (${table.fetched_by} = 'server' AND ${table.import_job_id} IS NOT NULL AND ${table.raw_payload_sha256} IS NOT NULL AND ${table.fetched_at} IS NOT NULL)`,
    ),
    check('score_records_manual_check', sql`${table.source} <> 'manual' OR ${table.verification} <> 'verified'`),
    check('score_records_source_check', sql`${table.source} <> 'demo'`),
    index('score_records_cursor_idx').on(table.save_id, table.revision),
    index('score_records_user_idx').on(table.user_id),
  ],
)

// Value and provenance changes that took effect (never `unchanged`, to avoid write amplification).
// Retention: at most 20 per (save_id, sheet_id).
export const scoreRecordEvents = pgTable(
  'score_record_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    save_id: text('save_id')
      .notNull()
      .references(() => scoreSaves.id, { onDelete: 'cascade' }),
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    sheet_id: text('sheet_id').notNull(),
    kind: text('kind').notNull(),
    achievement: integer('achievement'),
    combo_flag: text('combo_flag'),
    sync_flag: text('sync_flag'),
    dx_score: integer('dx_score'),
    best50_bucket: text('best50_bucket'),
    source: text('source').notNull(),
    claimed_source: text('claimed_source'),
    fetched_by: text('fetched_by').notNull(),
    verification: text('verification').notNull(),
    entry_method: text('entry_method'),
    source_account_id: text('source_account_id'),
    import_job_id: text('import_job_id'),
    raw_payload_sha256: text('raw_payload_sha256'),
    fetched_at: timestamptz('fetched_at'),
    client_mutation_id: text('client_mutation_id'),
    created_at: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    check(
      'score_record_events_kind_check',
      sql`${table.kind} IN ('import_applied', 'provenance_upgraded', 'manual_set', 'delete', 'restore', 'superseded')`,
    ),
    index('score_record_events_sheet_idx').on(table.save_id, table.sheet_id, table.id.desc().nullsFirst()),
  ],
)

// Idempotency ledger of client mutations (30-day TTL).
export const scoreMutations = pgTable(
  'score_mutations',
  {
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    mutation_id: text('mutation_id').notNull(), // client UUIDv7, persisted when queued
    save_id: text('save_id')
      .notNull()
      .references(() => scoreSaves.id, { onDelete: 'cascade' }),
    result: jsonb('result').notNull(),
    created_at: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.user_id, table.mutation_id] })],
)

// Rating snapshots computed by clients after a sync (#184).
export const scoreSaveSnapshots = pgTable(
  'score_save_snapshots',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    save_id: text('save_id')
      .notNull()
      .references(() => scoreSaves.id, { onDelete: 'cascade' }),
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    at_revision: bigint('at_revision', { mode: 'number' }).notNull(),
    b15_sum: integer('b15_sum').notNull(),
    b35_sum: integer('b35_sum').notNull(),
    b50_sum: integer('b50_sum').notNull(),
    record_count: integer('record_count').notNull(),
    game_version: text('game_version').notNull(),
    detail: jsonb('detail'), // opaque, computed by the client
    created_at: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [index('score_save_snapshots_save_idx').on(table.save_id, table.created_at.desc().nullsFirst())],
)

export const scorePlaylogs = pgTable(
  'score_playlogs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    save_id: text('save_id')
      .notNull()
      .references(() => scoreSaves.id, { onDelete: 'cascade' }),
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    sheet_id: text('sheet_id').notNull(),
    played_at: timestamptz('played_at').notNull(),
    track: smallint('track'),
    place_name: text('place_name'),
    region: text('region'),
    achievement: integer('achievement').notNull(),
    dx_score: integer('dx_score'),
    combo_flag: text('combo_flag'),
    sync_flag: text('sync_flag'),
    fast_count: integer('fast_count'),
    late_count: integer('late_count'),
    provider_record_id: text('provider_record_id'),
    playlog_detail: jsonb('playlog_detail'),
    source: text('source').notNull(),
    claimed_source: text('claimed_source'),
    fetched_by: text('fetched_by').notNull(),
    verification: text('verification').notNull(),
    entry_method: text('entry_method').notNull(),
    source_account_id: text('source_account_id'),
    import_job_id: text('import_job_id'),
    raw_payload_sha256: text('raw_payload_sha256'),
    fetched_at: timestamptz('fetched_at'),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    created_at: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    check('score_playlogs_sheet_id_check', sql`${table.sheet_id} ~ '^dsht_[23456789abcdefghjkmnpqrstvwxyz]{10}$'`),
    check('score_playlogs_track_check', sql`${table.track} IS NULL OR ${table.track} BETWEEN 1 AND 10`),
    check(
      'score_playlogs_region_check',
      sql`${table.region} IS NULL OR ${table.region} IN ('jp', 'intl', 'cn', '_generic')`,
    ),
    check('score_playlogs_achievement_check', sql`${table.achievement} BETWEEN 0 AND 1010000`),
    check('score_playlogs_dx_score_check', sql`${table.dx_score} IS NULL OR ${table.dx_score} >= 0`),
    check('score_playlogs_combo_flag_check', sql`${table.combo_flag} IN ('fc', 'fcp', 'ap', 'app')`),
    check('score_playlogs_sync_flag_check', sql`${table.sync_flag} IN ('fs', 'fsp', 'fsd', 'fsdp', 'sync')`),
    check('score_playlogs_fast_count_check', sql`${table.fast_count} IS NULL OR ${table.fast_count} >= 0`),
    check('score_playlogs_late_count_check', sql`${table.late_count} IS NULL OR ${table.late_count} >= 0`),
    check('score_playlogs_source_check', sql`${table.source} <> 'demo'`),
    check(
      'score_playlogs_claimed_source_check',
      sql`${table.claimed_source} IS NULL OR lower(${table.claimed_source}) <> 'demo'`,
    ),
    check('score_playlogs_fetched_by_check', sql`${table.fetched_by} IN ('server', 'client')`),
    check(
      'score_playlogs_verification_check',
      sql`${table.verification} IN ('verified', 'client_reported', 'user_edited')`,
    ),
    check(
      'score_playlogs_entry_method_check',
      sql`${table.entry_method} IN ('import', 'typed', 'keypad', 'photo', 'file', 'migration')`,
    ),
    check(
      'score_playlogs_verified_check',
      sql`${table.verification} <> 'verified' OR (${table.fetched_by} = 'server' AND ${table.import_job_id} IS NOT NULL AND ${table.raw_payload_sha256} IS NOT NULL AND ${table.fetched_at} IS NOT NULL)`,
    ),
    unique('score_playlogs_dedup_key')
      .on(table.save_id, table.sheet_id, table.played_at, table.track, table.achievement)
      .nullsNotDistinct(),
    index('score_playlogs_cursor_idx').on(table.save_id, table.revision),
    index('score_playlogs_recent_idx').on(table.save_id, table.played_at.desc(), table.id.desc()),
    index('score_playlogs_user_idx').on(table.user_id),
  ],
)

// --- Personal Access Tokens (Agent PATs, gekichumai/meta#125) ---

export const personalAccessTokens = pgTable(
  'personal_access_tokens',
  {
    id: text('id').primaryKey(), // 'dpat_' + nanoid
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    token_prefix: text('token_prefix').notNull(),
    token_hash: text('token_hash').notNull().unique(),
    scopes: text('scopes').array().notNull(),
    // CRITICAL: ON DELETE CASCADE so deleting a pinned save never widens a single-save token into an all-saves token.
    pinned_save_id: text('pinned_save_id').references(() => scoreSaves.id, { onDelete: 'cascade' }),
    expires_at: timestamptz('expires_at'),
    last_used_at: timestamptz('last_used_at'),
    revoked_at: timestamptz('revoked_at'),
    created_at: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('personal_access_tokens_user_idx').on(table.user_id),
    check('personal_access_tokens_name_check', sql`char_length(${table.name}) BETWEEN 1 AND 64`),
    check('personal_access_tokens_scopes_nonempty_check', sql`cardinality(${table.scopes}) > 0`),
    check(
      'personal_access_tokens_scopes_valid_check',
      sql`${table.scopes} <@ ARRAY['scores:read', 'imports:trigger', 'scores:write']::text[]`,
    ),
  ],
)

// --- OAuth 2.1 Authorization Server (gekichumai/meta#126) ---

export const oauthClients = pgTable(
  'oauth_clients',
  {
    client_id: text('client_id').primaryKey(), // 'dxr_cli_' + nanoid
    client_name: text('client_name').notNull(),
    client_uri: text('client_uri'),
    redirect_uris: text('redirect_uris').array().notNull(),
    registration_type: text('registration_type').notNull(), // 'dcr' | 'allowlisted'
    token_endpoint_auth_method: text('token_endpoint_auth_method').notNull(), // 'none' | 'client_secret_post'
    client_secret_hash: text('client_secret_hash'),
    allowed_scopes: text('allowed_scopes').array().notNull(),
    registered_by_ip_hash: text('registered_by_ip_hash'),
    revoked_at: timestamptz('revoked_at'),
    created_at: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    check('oauth_clients_name_check', sql`char_length(${table.client_name}) BETWEEN 1 AND 128`),
    check('oauth_clients_registration_type_check', sql`${table.registration_type} IN ('dcr', 'allowlisted')`),
    check(
      'oauth_clients_auth_method_check',
      sql`${table.token_endpoint_auth_method} IN ('none', 'client_secret_post')`,
    ),
    check('oauth_clients_redirect_uris_nonempty_check', sql`cardinality(${table.redirect_uris}) > 0`),
    check('oauth_clients_allowed_scopes_nonempty_check', sql`cardinality(${table.allowed_scopes}) > 0`),
    check(
      'oauth_clients_allowed_scopes_valid_check',
      sql`${table.allowed_scopes} <@ ARRAY['scores:read', 'imports:trigger', 'scores:write']::text[]`,
    ),
    check(
      'oauth_clients_secret_consistency_check',
      sql`(${table.token_endpoint_auth_method} = 'none' AND ${table.client_secret_hash} IS NULL) OR (${table.token_endpoint_auth_method} = 'client_secret_post' AND ${table.client_secret_hash} IS NOT NULL)`,
    ),
  ],
)

export const oauthAuthorizationCodes = pgTable(
  'oauth_authorization_codes',
  {
    code_hash: text('code_hash').primaryKey(),
    client_id: text('client_id')
      .notNull()
      .references(() => oauthClients.client_id, { onDelete: 'cascade' }),
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    redirect_uri: text('redirect_uri').notNull(),
    scopes: text('scopes').array().notNull(),
    // CRITICAL: ON DELETE CASCADE so deleting a pinned save never widens an authorization code into all-saves access.
    pinned_save_id: text('pinned_save_id').references(() => scoreSaves.id, { onDelete: 'cascade' }),
    code_challenge: text('code_challenge').notNull(),
    code_challenge_method: text('code_challenge_method').default('S256').notNull(),
    resource: text('resource'),
    expires_at: timestamptz('expires_at').notNull(),
    consumed_at: timestamptz('consumed_at'),
    created_at: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('oauth_authorization_codes_user_idx').on(table.user_id),
    index('oauth_authorization_codes_expires_idx').on(table.expires_at),
    check('oauth_authorization_codes_method_check', sql`${table.code_challenge_method} = 'S256'`),
    check('oauth_authorization_codes_scopes_nonempty_check', sql`cardinality(${table.scopes}) > 0`),
    check(
      'oauth_authorization_codes_scopes_valid_check',
      sql`${table.scopes} <@ ARRAY['scores:read', 'imports:trigger', 'scores:write']::text[]`,
    ),
  ],
)

export const oauthGrants = pgTable(
  'oauth_grants',
  {
    id: text('id').primaryKey(), // 'dgrt_' + nanoid
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    client_id: text('client_id')
      .notNull()
      .references(() => oauthClients.client_id, { onDelete: 'cascade' }),
    scopes: text('scopes').array().notNull(),
    // CRITICAL: ON DELETE CASCADE so deleting a pinned save never widens a single-save grant into an all-saves grant.
    pinned_save_id: text('pinned_save_id').references(() => scoreSaves.id, { onDelete: 'cascade' }),
    resource: text('resource'),
    revoked_at: timestamptz('revoked_at'),
    last_used_at: timestamptz('last_used_at'),
    created_at: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('oauth_grants_user_idx').on(table.user_id),
    index('oauth_grants_client_idx').on(table.client_id),
    check('oauth_grants_scopes_nonempty_check', sql`cardinality(${table.scopes}) > 0`),
    check(
      'oauth_grants_scopes_valid_check',
      sql`${table.scopes} <@ ARRAY['scores:read', 'imports:trigger', 'scores:write']::text[]`,
    ),
  ],
)

export const oauthTokens = pgTable(
  'oauth_tokens',
  {
    id: text('id').primaryKey(), // 'dtok_' + nanoid
    grant_id: text('grant_id')
      .notNull()
      .references(() => oauthGrants.id, { onDelete: 'cascade' }),
    user_id: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    access_token_hash: text('access_token_hash').notNull().unique(),
    refresh_token_hash: text('refresh_token_hash').notNull().unique(),
    access_expires_at: timestamptz('access_expires_at').notNull(),
    refresh_expires_at: timestamptz('refresh_expires_at').notNull(),
    rotated_at: timestamptz('rotated_at'),
    revoked_at: timestamptz('revoked_at'),
    created_at: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [index('oauth_tokens_grant_idx').on(table.grant_id), index('oauth_tokens_user_idx').on(table.user_id)],
)

// --- Arcade Location Tables ---
//
// The crawler owns writes to this schema. These definitions let the API query
// the normalized current projection and keep Drizzle migrations in sync with
// the crawler's PostgreSQL contract.
// Deployment order: apply the backend migration before the crawler's first
// ensure_schema call because generated CREATE SCHEMA migrations are one-shot.

export const arcade = pgSchema('arcade')

export const arcadeChains = arcade.table(
  'chains',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    country_codes: text('country_codes').array().notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [check('chains_country_codes_nonempty_check', sql`cardinality(${table.country_codes}) > 0`)],
)

export const arcadeGames = arcade.table(
  'games',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    manufacturer: text('manufacturer').notNull(),
    active: boolean('active').default(true).notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('arcade_games_active_name_idx').on(table.active, table.name)],
)

export const arcadeGameSourceMappings = arcade.table(
  'game_source_mappings',
  {
    source: text('source').notNull(),
    source_game_id: text('source_game_id').notNull(),
    game_id: text('game_id')
      .notNull()
      .references(() => arcadeGames.id),
    external_name: text('external_name'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
    active: boolean('active').default(true).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.source, table.source_game_id],
    }),
    index('game_source_mappings_game_id_idx').on(table.game_id),
  ],
)

export const arcadeCrawlRuns = arcade.table(
  'crawl_runs',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    source: text('source').notNull(),
    started_at: timestamp('started_at', { withTimezone: true }).notNull(),
    finished_at: timestamp('finished_at', { withTimezone: true }),
    status: text('status').notNull(),
    is_complete: boolean('is_complete').default(false).notNull(),
    record_count: integer('record_count').default(0).notNull(),
    error: text('error'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
  },
  (table) => [
    check('arcade_crawl_runs_status_check', sql`${table.status} in ('running', 'succeeded', 'failed')`),
    check('arcade_crawl_runs_record_count_check', sql`${table.record_count} >= 0`),
    index('crawl_runs_source_started_idx').on(table.source, table.started_at.desc()),
  ],
)

export const arcadeVenues = arcade.table(
  'venues',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    public_id: text('public_id').notNull(),
    name: text('name').notNull(),
    normalized_name: text('normalized_name').notNull(),
    chain_id: text('chain_id').references(() => arcadeChains.id),
    country_code: text('country_code'),
    region: text('region'),
    city: text('city'),
    address: text('address'),
    normalized_address: text('normalized_address'),
    postal_code: text('postal_code'),
    phone: text('phone'),
    website_url: text('website_url'),
    timezone: text('timezone'),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('venues_public_id_unique').on(table.public_id),
    check('venues_public_id_check', sql`${table.public_id} ~ '^dven_[23456789abcdefghjkmnpqrstvwxyz]{10}$'`),
    check('venues_coordinates_paired_check', sql`(${table.latitude} is null) = (${table.longitude} is null)`),
    check('venues_latitude_range_check', sql`${table.latitude} is null or ${table.latitude} between -90 and 90`),
    check('venues_longitude_range_check', sql`${table.longitude} is null or ${table.longitude} between -180 and 180`),
    check(
      'venues_coordinates_nonzero_check',
      sql`${table.latitude} is null or ${table.latitude} <> 0 or ${table.longitude} <> 0`,
    ),
    index('venues_normalized_name_idx').on(table.normalized_name),
    index('venues_chain_id_idx').on(table.chain_id),
    index('venues_location_idx').on(table.country_code, table.region, table.city),
    index('venues_coordinates_idx').on(table.latitude, table.longitude),
    index('venues_name_address_idx').on(table.normalized_name, table.normalized_address),
  ],
)

export const arcadeInstallationIdentities = arcade.table(
  'installation_identities',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    public_id: text('public_id').notNull(),
    venue_id: bigint('venue_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeVenues.id, { onDelete: 'cascade' }),
    game_id: text('game_id')
      .notNull()
      .references(() => arcadeGames.id),
    version: text('version'),
    cabinet_model: text('cabinet_model'),
    region: text('region'),
    network: text('network'),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('installation_identities_public_id_unique').on(table.public_id),
    unique('installation_identities_logical_identity_unique')
      .on(table.venue_id, table.game_id, table.region, table.network, table.version, table.cabinet_model)
      .nullsNotDistinct(),
    check(
      'installation_identities_public_id_check',
      sql`${table.public_id} ~ '^dins_[23456789abcdefghjkmnpqrstvwxyz]{10}$'`,
    ),
    index('installation_identities_venue_idx').on(table.venue_id),
    index('installation_identities_game_idx').on(table.game_id),
  ],
)

export const arcadeVenueChainDecisions = arcade.table(
  'venue_chain_decisions',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    venue_id: bigint('venue_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeVenues.id),
    classifier_version: text('classifier_version').notNull(),
    input_hash: text('input_hash').notNull(),
    decision: text('decision').notNull(),
    chain_id: text('chain_id').references(() => arcadeChains.id),
    previous_chain_id: text('previous_chain_id').references(() => arcadeChains.id),
    evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull(),
    decided_at: timestamp('decided_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('venue_chain_decisions_input_hash_check', sql`length(${table.input_hash}) = 64`),
    check('venue_chain_decisions_decision_check', sql`${table.decision} in ('matched', 'unmatched', 'ambiguous')`),
    check(
      'venue_chain_decisions_chain_coherence_check',
      sql`(${table.decision} = 'matched') = (${table.chain_id} is not null)`,
    ),
    index('venue_chain_decisions_venue_idx').on(table.venue_id, table.decided_at.desc()),
  ],
)

export const arcadeVenueSources = arcade.table(
  'venue_sources',
  {
    source: text('source').notNull(),
    source_venue_id: text('source_venue_id').notNull(),
    venue_id: bigint('venue_id', { mode: 'bigint' }).references(() => arcadeVenues.id),
    name: text('name').notNull(),
    normalized_name: text('normalized_name').notNull(),
    address: text('address'),
    normalized_address: text('normalized_address'),
    country_code: text('country_code'),
    region: text('region'),
    city: text('city'),
    postal_code: text('postal_code'),
    phone: text('phone'),
    website_url: text('website_url'),
    timezone: text('timezone'),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    source_url: text('source_url'),
    payload_hash: text('payload_hash'),
    first_seen_run_id: bigint('first_seen_run_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeCrawlRuns.id),
    last_seen_run_id: bigint('last_seen_run_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeCrawlRuns.id),
    last_seen_at: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    active: boolean('active').default(true).notNull(),
    raw: jsonb('raw').$type<Record<string, unknown>>().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.source, table.source_venue_id],
    }),
    check('venue_sources_coordinates_paired_check', sql`(${table.latitude} is null) = (${table.longitude} is null)`),
    check('venue_sources_latitude_range_check', sql`${table.latitude} is null or ${table.latitude} between -90 and 90`),
    check(
      'venue_sources_longitude_range_check',
      sql`${table.longitude} is null or ${table.longitude} between -180 and 180`,
    ),
    check(
      'venue_sources_coordinates_nonzero_check',
      sql`${table.latitude} is null or ${table.latitude} <> 0 or ${table.longitude} <> 0`,
    ),
    index('venue_sources_venue_id_idx').on(table.venue_id),
    index('venue_sources_normalized_name_idx').on(table.normalized_name),
    index('venue_sources_active_seen_idx').on(table.active, table.last_seen_run_id),
  ],
)

export const arcadeVenueMatches = arcade.table(
  'venue_matches',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    source: text('source').notNull(),
    source_venue_id: text('source_venue_id').notNull(),
    venue_id: bigint('venue_id', { mode: 'bigint' }).references(() => arcadeVenues.id),
    decision: text('decision').notNull(),
    score: doublePrecision('score'),
    reason: jsonb('reason').$type<Record<string, unknown>>().default({}).notNull(),
    decided_by: text('decided_by').notNull(),
    crawl_run_id: bigint('crawl_run_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeCrawlRuns.id),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'arcade_venue_matches_decision_check',
      sql`${table.decision} in ('exact_source_id', 'curated', 'auto', 'ambiguous', 'unmatched')`,
    ),
    check('arcade_venue_matches_score_check', sql`${table.score} is null or ${table.score} between 0 and 1`),
    index('venue_matches_source_idx').on(table.source, table.source_venue_id, table.created_at.desc()),
    index('venue_matches_venue_id_idx').on(table.venue_id),
  ],
)

export const arcadeInstallationObservations = arcade.table(
  'installation_observations',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    crawl_run_id: bigint('crawl_run_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeCrawlRuns.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    source_venue_id: text('source_venue_id').notNull(),
    game_id: text('game_id')
      .notNull()
      .references(() => arcadeGames.id),
    observed_at: timestamp('observed_at', { withTimezone: true }).notNull(),
    machine_count: integer('machine_count'),
    version: text('version'),
    cabinet_model: text('cabinet_model'),
    status: text('status'),
    region: text('region'),
    network: text('network'),
    price: text('price'),
    condition: text('condition'),
    confidence: doublePrecision('confidence'),
    source_url: text('source_url'),
    raw: jsonb('raw').$type<Record<string, unknown>>().notNull(),
  },
  (table) => [
    unique('arcade_installation_observations_identity_unique')
      .on(
        table.crawl_run_id,
        table.source,
        table.source_venue_id,
        table.game_id,
        table.region,
        table.network,
        table.version,
        table.cabinet_model,
      )
      .nullsNotDistinct(),
    check(
      'arcade_installation_observations_count_check',
      sql`${table.machine_count} is null or ${table.machine_count} >= 0`,
    ),
    check(
      'arcade_installation_observations_confidence_check',
      sql`${table.confidence} is null or ${table.confidence} between 0 and 1`,
    ),
    index('installation_observations_game_idx').on(table.game_id),
    index('installation_observations_source_venue_idx').on(table.source, table.source_venue_id),
    index('installation_observations_observed_idx').on(table.observed_at.desc()),
  ],
)

export const arcadeInstallations = arcade.table(
  'installations',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    installation_identity_id: bigint('installation_identity_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeInstallationIdentities.id, { onDelete: 'cascade' }),
    venue_id: bigint('venue_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeVenues.id, { onDelete: 'cascade' }),
    game_id: text('game_id')
      .notNull()
      .references(() => arcadeGames.id),
    version: text('version'),
    cabinet_model: text('cabinet_model'),
    machine_count: integer('machine_count'),
    status: text('status'),
    region: text('region'),
    network: text('network'),
    price: text('price'),
    condition: text('condition'),
    confidence: doublePrecision('confidence'),
    observed_at: timestamp('observed_at', { withTimezone: true }).notNull(),
    last_crawl_run_id: bigint('last_crawl_run_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeCrawlRuns.id),
    source: text('source').notNull(),
    source_url: text('source_url'),
    provenance: jsonb('provenance').$type<Array<Record<string, unknown>>>().default([]).notNull(),
    absent_since: timestamp('absent_since', { withTimezone: true }),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('arcade_installations_identity_unique')
      .on(table.venue_id, table.game_id, table.source, table.region, table.network, table.version, table.cabinet_model)
      .nullsNotDistinct(),
    check('arcade_installations_count_check', sql`${table.machine_count} is null or ${table.machine_count} >= 0`),
    check(
      'arcade_installations_confidence_check',
      sql`${table.confidence} is null or ${table.confidence} between 0 and 1`,
    ),
    index('installations_game_idx').on(table.game_id),
    index('installations_identity_idx').on(table.installation_identity_id),
    index('installations_venue_active_idx').on(table.venue_id, table.absent_since),
    index('installations_game_active_idx').on(table.game_id, table.absent_since),
  ],
)

export const arcadeGeocodingObservations = arcade.table(
  'geocoding_observations',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    venue_id: bigint('venue_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeVenues.id),
    provider: text('provider').notNull(),
    operation: text('operation').notNull(),
    observed_at: timestamp('observed_at', { withTimezone: true }).notNull(),
    request_address: text('request_address').notNull(),
    request_city: text('request_city'),
    request_hash: text('request_hash').notNull(),
    attempt: smallint('attempt').notNull(),
    status: text('status').notNull(),
    infocode: text('infocode'),
    level: text('level'),
    rejection_reason: text('rejection_reason'),
    gcj02_longitude: doublePrecision('gcj02_longitude'),
    gcj02_latitude: doublePrecision('gcj02_latitude'),
    reported_crs: text('reported_crs').notNull(),
    wgs84_longitude: doublePrecision('wgs84_longitude'),
    wgs84_latitude: doublePrecision('wgs84_latitude'),
    normalized_crs: text('normalized_crs').notNull(),
    quality: doublePrecision('quality'),
    raw_response: jsonb('raw_response').$type<Record<string, unknown>>().notNull(),
    provenance: jsonb('provenance').$type<Record<string, unknown>>().notNull(),
    terminal: boolean('terminal').default(false).notNull(),
  },
  (table) => [
    check('geocoding_observations_operation_check', sql`${table.operation} in ('geocode', 'poi_search')`),
    check('geocoding_observations_request_hash_check', sql`length(${table.request_hash}) = 64`),
    check('geocoding_observations_attempt_check', sql`${table.attempt} > 0`),
    check('geocoding_observations_status_check', sql`${table.status} in ('accepted', 'rejected', 'error')`),
    check('geocoding_observations_reported_crs_check', sql`${table.reported_crs} = 'GCJ-02'`),
    check('geocoding_observations_normalized_crs_check', sql`${table.normalized_crs} = 'WGS84'`),
    check('geocoding_observations_quality_check', sql`${table.quality} is null or ${table.quality} between 0 and 1`),
    check(
      'geocoding_observations_gcj02_paired_check',
      sql`(${table.gcj02_latitude} is null) = (${table.gcj02_longitude} is null)`,
    ),
    check(
      'geocoding_observations_wgs84_paired_check',
      sql`(${table.wgs84_latitude} is null) = (${table.wgs84_longitude} is null)`,
    ),
    index('geocoding_observations_venue_observed_idx').on(table.venue_id, table.observed_at.desc()),
    index('geocoding_observations_resume_idx').on(table.provider, table.venue_id, table.request_hash, table.terminal),
  ],
)

export const arcadeGeocodingCoordinateDecisions = arcade.table(
  'geocoding_coordinate_decisions',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    observation_id: bigint('observation_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeGeocodingObservations.id),
    venue_id: bigint('venue_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeVenues.id),
    decided_at: timestamp('decided_at', { withTimezone: true }).notNull(),
    decision: text('decision').notNull(),
    wgs84_longitude: doublePrecision('wgs84_longitude').notNull(),
    wgs84_latitude: doublePrecision('wgs84_latitude').notNull(),
    reason: text('reason').notNull(),
    provenance: jsonb('provenance').$type<Record<string, unknown>>().notNull(),
  },
  (table) => [
    unique('geocoding_coordinate_decisions_observation_id_key').on(table.observation_id),
    check('geocoding_coordinate_decisions_decision_check', sql`${table.decision} in ('applied', 'skipped_non_null')`),
    check('geocoding_coordinate_decisions_latitude_range_check', sql`${table.wgs84_latitude} between -90 and 90`),
    check('geocoding_coordinate_decisions_longitude_range_check', sql`${table.wgs84_longitude} between -180 and 180`),
    index('geocoding_coordinate_decisions_venue_idx').on(table.venue_id, table.decided_at.desc()),
  ],
)

export const arcadeGeocodingCoordinateInvalidations = arcade.table(
  'geocoding_coordinate_invalidations',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    decision_id: bigint('decision_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeGeocodingCoordinateDecisions.id),
    venue_id: bigint('venue_id', { mode: 'bigint' })
      .notNull()
      .references(() => arcadeVenues.id),
    invalidated_at: timestamp('invalidated_at', { withTimezone: true }).notNull(),
    prior_wgs84_longitude: doublePrecision('prior_wgs84_longitude').notNull(),
    prior_wgs84_latitude: doublePrecision('prior_wgs84_latitude').notNull(),
    reason: text('reason').notNull(),
    provenance: jsonb('provenance').$type<Record<string, unknown>>().notNull(),
  },
  (table) => [
    unique('geocoding_coordinate_invalidations_decision_id_key').on(table.decision_id),
    check(
      'geocoding_coordinate_invalidations_reason_check',
      sql`${table.reason} in ('trusted_source_attached', 'trusted_source_changed')`,
    ),
    check(
      'geocoding_coordinate_invalidations_latitude_range_check',
      sql`${table.prior_wgs84_latitude} between -90 and 90`,
    ),
    check(
      'geocoding_coordinate_invalidations_longitude_range_check',
      sql`${table.prior_wgs84_longitude} between -180 and 180`,
    ),
    index('geocoding_coordinate_invalidations_venue_idx').on(table.venue_id, table.invalidated_at.desc()),
  ],
)

// --- Relations ---

export const tagGroupsRelations = relations(tagGroups, ({ many }) => ({
  tags: many(tags),
}))

export const tagsRelations = relations(tags, ({ one, many }) => ({
  group: one(tagGroups, {
    fields: [tags.group_id],
    references: [tagGroups.id],
  }),
  createdBy: one(user, {
    fields: [tags.created_by],
    references: [user.id],
  }),
  tagSongs: many(tagSongs),
}))

export const tagSongsRelations = relations(tagSongs, ({ one, many }) => ({
  tag: one(tags, {
    fields: [tagSongs.tag_id],
    references: [tags.id],
  }),
  createdBy: one(user, {
    fields: [tagSongs.created_by],
    references: [user.id],
  }),
  votes: many(tagSongVotes),
}))

export const tagSongVotesRelations = relations(tagSongVotes, ({ one }) => ({
  tagSong: one(tagSongs, {
    fields: [tagSongVotes.tag_song_id],
    references: [tagSongs.id],
  }),
  user: one(user, {
    fields: [tagSongVotes.user_id],
    references: [user.id],
  }),
}))

export const profilesRelations = relations(profiles, ({ one }) => ({
  user: one(user, {
    fields: [profiles.id],
    references: [user.id],
  }),
}))

export const commentsRelations = relations(comments, ({ one, many }) => ({
  author: one(user, {
    fields: [comments.created_by],
    references: [user.id],
  }),
  parent: one(comments, {
    fields: [comments.parent_id],
    references: [comments.id],
    relationName: 'comment_replies',
  }),
  replies: many(comments, {
    relationName: 'comment_replies',
  }),
}))

export const songAliasesRelations = relations(songAliases, ({ one }) => ({
  creator: one(user, {
    fields: [songAliases.created_by],
    references: [user.id],
  }),
}))

export const lxnsOauthStatesRelations = relations(lxnsOauthStates, ({ one }) => ({
  user: one(user, {
    fields: [lxnsOauthStates.user_id],
    references: [user.id],
  }),
}))

export const lxnsOauthTokensRelations = relations(lxnsOauthTokens, ({ one }) => ({
  user: one(user, {
    fields: [lxnsOauthTokens.user_id],
    references: [user.id],
  }),
}))

export const userExtraRelations = relations(user, ({ one, many }) => ({
  profile: one(profiles),
  tags: many(tags),
  tagSongs: many(tagSongs),
  tagSongVotes: many(tagSongVotes),
  comments: many(comments),
  songAliases: many(songAliases),
  lxnsOauthToken: one(lxnsOauthTokens),
}))
/**
 * Global announcements (gekichumai/meta#49). Text columns map language tags to text, so a new language needs no
 * migration; the admin API validates the tags against the shared list (`@gekichumai/api-contract` locales) and is
 * the only writer. This backend only reads them (GET /api/v1/announcements). Nothing is deleted: ending an
 * announcement sets `ends_at`.
 */
export const announcements = pgTable(
  'announcements',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    revision: integer('revision').default(1).notNull(),
    severity: text('severity', { enum: ['info', 'warning', 'critical'] }).notNull(),
    title: jsonb('title').$type<Record<string, string>>().notNull(),
    body: jsonb('body').$type<Record<string, string>>().notNull(),
    link_url: text('link_url'),
    link_label: jsonb('link_label').$type<Record<string, string>>(),
    starts_at: timestamp('starts_at', { withTimezone: true }).defaultNow().notNull(),
    ends_at: timestamp('ends_at', { withTimezone: true }),
    platforms: text('platforms')
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    regions: text('regions')
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    min_app_version: text('min_app_version'),
    max_app_version: text('max_app_version'),
    dismissible: boolean('dismissible').default(true).notNull(),
    /**
     * Who wrote it: `human:<user id>` or `agent:<token id>` (admin API principals). Text, not a foreign key, since
     * agents are not users and authorship must outlive an account.
     */
    created_by: text('created_by').notNull(),
    updated_by: text('updated_by').notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('announcements_severity_check', sql`${table.severity} IN ('info', 'warning', 'critical')`),
    check('announcements_title_has_en', sql`${table.title} ? 'en'`),
    check('announcements_body_has_en', sql`${table.body} ? 'en'`),
    check('announcements_window_check', sql`${table.ends_at} IS NULL OR ${table.ends_at} > ${table.starts_at}`),
    check('announcements_created_by_check', sql`${table.created_by} ~ '^(human|agent):.+$'`),
    check('announcements_updated_by_check', sql`${table.updated_by} ~ '^(human|agent):.+$'`),
    index('announcements_ends_at').on(table.ends_at),
  ],
)
/**
 * The vocabulary of maimai NET player icons and nameplates (meta#88). maimai NET serves each one under a hashed file
 * name; a row gives that name our own stable id and, once known, the object in the `dxrating-assets` bucket it shows.
 * APIs answer only the CDN URL of `cdn_path`: never the NET file name, and never a game id. A NET import records each
 * name it sees and tries to match it with the shipped fingerprint index (`resolved_by = 'index'`); the operator script
 * (`scripts/net-assets/backfill.ts`) resolves the rest, matching or uploading under `assetbundle/net-<kind>/<id>.png`.
 */
export const netAssetVocabulary = pgTable(
  'net_asset_vocabulary',
  {
    id: text('id').primaryKey(), // 'dpa_' + 16 of [a-z0-9]
    kind: text('kind', { enum: ['icon', 'plate'] }).notNull(),
    /** The file name maimai NET serves the image under, without `.png` */
    source_key: text('source_key').notNull(),
    /** The public maimai NET URL the image was first seen at */
    source_url: text('source_url').notNull(),
    /** The object's path in `dxrating-assets`; NULL until known */
    cdn_path: text('cdn_path'),
    resolved_by: text('resolved_by', { enum: ['index', 'operator_match', 'operator_upload', 'manual'] }),
    resolved_at: timestamptz('resolved_at'),
    /** When an import last tried to match it; retried at most every 6 hours */
    match_attempted_at: timestamptz('match_attempted_at'),
    seen_count: integer('seen_count').default(1).notNull(),
    first_seen_at: timestamptz('first_seen_at').defaultNow().notNull(),
    last_seen_at: timestamptz('last_seen_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('net_asset_vocabulary_source_key').on(table.kind, table.source_key),
    index('net_asset_vocabulary_unresolved')
      .on(table.first_seen_at)
      .where(sql`${table.cdn_path} IS NULL`),
    check('net_asset_vocabulary_id_check', sql`${table.id} ~ '^dpa_[a-z0-9]{16}$'`),
    check('net_asset_vocabulary_kind_check', sql`${table.kind} IN ('icon', 'plate')`),
    check('net_asset_vocabulary_source_key_check', sql`${table.source_key} ~ '^[A-Za-z0-9_-]{1,64}$'`),
    check(
      'net_asset_vocabulary_source_url_check',
      sql`${table.source_url} ~ '^https://(maimaidx\\.jp|maimaidx-eng\\.com)/maimai-mobile/img/(Icon|NamePlate)/[A-Za-z0-9_-]{1,64}\\.png$'`,
    ),
    check(
      'net_asset_vocabulary_cdn_path_check',
      sql`${table.cdn_path} ~ '^assetbundle/[a-z0-9_-]+/[A-Za-z0-9_-]+\\.png$'`,
    ),
    check(
      'net_asset_vocabulary_resolved_by_check',
      sql`${table.resolved_by} IN ('index', 'operator_match', 'operator_upload', 'manual')`,
    ),
    check(
      'net_asset_vocabulary_resolution_check',
      sql`(${table.cdn_path} IS NULL) = (${table.resolved_by} IS NULL) AND (${table.cdn_path} IS NULL) = (${table.resolved_at} IS NULL)`,
    ),
  ],
)
/**
 * The app update policy of each platform (gekichumai/dxrating-ios#244), served by GET /api/v1/app-update/{platform}.
 * One row per platform; no row means nothing announced and nothing forced. The operator CLI (`src/app-update-set.ts`)
 * is the only writer and validates a whole policy before it writes. Values are checked again on every read, so a row
 * edited by hand that breaks a rule is served as the safe default (and reported), never as a 500 or a forced update.
 * Text columns map language tags to text, like `announcements`, so a new language needs no migration.
 */
export const appUpdatePolicies = pgTable(
  'app_update_policies',
  {
    platform: text('platform').primaryKey(),
    latest_version: text('latest_version'),
    minimum_version: text('minimum_version'),
    store_url: text('store_url'),
    summary: jsonb('summary')
      .$type<Record<string, string>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    changelog_markdown: jsonb('changelog_markdown')
      .$type<Record<string, string>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    /** Who ran the CLI (`--by`, else the shell user), for the record */
    updated_by: text('updated_by').notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [check('app_update_policies_platform_check', sql`${table.platform} ~ '^[a-z][a-z0-9_-]{0,31}$'`)],
)