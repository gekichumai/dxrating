BEGIN;
ALTER TABLE "score_import_jobs" DROP CONSTRAINT IF EXISTS "score_import_jobs_source_account_kind_check",
  ADD CONSTRAINT "score_import_jobs_source_account_kind_check" CHECK ("source_account_kind" IN ('friend_code', 'lxns_friend_code', 'df_username', 'df_qq', 'segaid_hash', 'claimed', 'maishift_handle'));
ALTER TABLE "score_import_jobs" DROP CONSTRAINT IF EXISTS "score_import_jobs_source_check",
  ADD CONSTRAINT "score_import_jobs_source_check" CHECK ("source" IN ('maimai-net-jp', 'maimai-net-intl', 'lxns', 'diving-fish', 'maishift-jp', 'maishift-intl', 'aqua-dx', 'mu-net', 'aqua-sqlite', 'dxrating-json', 'legacy-local'));
DROP TABLE IF EXISTS "kamaitachi_oauth_tokens";
DROP TABLE IF EXISTS "kamaitachi_oauth_states";
DROP TABLE IF EXISTS "diving_fish_oauth_tokens";
DROP TABLE IF EXISTS "diving_fish_oauth_states";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "name" = '20261207093310_diving_fish_kamaitachi_oauth';
COMMIT;
