BEGIN;
DROP TABLE IF EXISTS "personal_access_tokens";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "name" = '20261209082020_personal_access_tokens';
COMMIT;
