BEGIN;
DROP TABLE IF EXISTS "oauth_tokens";
DROP TABLE IF EXISTS "oauth_grants";
DROP TABLE IF EXISTS "oauth_authorization_codes";
DROP TABLE IF EXISTS "oauth_clients";
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "name" = '20261209132259_oauth_authorization_server';
COMMIT;
