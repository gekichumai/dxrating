-- Hand-written rollback for 20261129210805_app_update_policies. The Drizzle migrator never reads this file;
-- CI runs it in the up -> down -> up round trip (scripts/migration-roundtrip.ts).
-- An older image never reads the table, so a rollback can keep it. Running this forgets every platform's update
-- policy, which is the safe default: nothing announced, nothing forced.
BEGIN;
DROP TABLE IF EXISTS "app_update_policies";
-- Forget the ledger entry so a later deployment applies the migration again.
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "name" = '20261129210805_app_update_policies';
COMMIT;
