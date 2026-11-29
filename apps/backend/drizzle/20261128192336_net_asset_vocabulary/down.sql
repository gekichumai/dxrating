-- Hand-written rollback for 20261128192336_net_asset_vocabulary. The Drizzle migrator never reads this file;
-- CI runs it in the up -> down -> up round trip (scripts/migration-roundtrip.ts).
-- An older image never reads the table, so a rollback can keep it. Running this loses the vocabulary: every NET icon
-- and nameplate seen so far, and what each resolved to. The objects in the bucket stay.
BEGIN;
DROP TABLE IF EXISTS "net_asset_vocabulary";
-- Forget the ledger entry so a later deployment applies the migration again.
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "name" = '20261128192336_net_asset_vocabulary';
COMMIT;
