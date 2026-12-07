-- Hand-written rollback for 20261207070405_score_playlogs. The Drizzle migrator never reads this file;
-- CI runs it in the up -> down -> up round trip (scripts/migration-roundtrip.ts).
BEGIN;
DROP TABLE IF EXISTS "score_playlogs";
ALTER TABLE "score_saves" DROP COLUMN IF EXISTS "playlog_revision";
-- Forget the ledger entry so a later deployment applies the migration again.
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "name" = '20261207070405_score_playlogs';
COMMIT;
