CREATE TABLE "oauth_authorization_codes" (
	"code_hash" text PRIMARY KEY,
	"client_id" text NOT NULL,
	"user_id" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"scopes" text[] NOT NULL,
	"pinned_save_id" text,
	"code_challenge" text NOT NULL,
	"code_challenge_method" text DEFAULT 'S256' NOT NULL,
	"resource" text,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_authorization_codes_method_check" CHECK ("code_challenge_method" = 'S256'),
	CONSTRAINT "oauth_authorization_codes_scopes_nonempty_check" CHECK (cardinality("scopes") > 0),
	CONSTRAINT "oauth_authorization_codes_scopes_valid_check" CHECK ("scopes" <@ ARRAY['scores:read', 'imports:trigger', 'scores:write']::text[])
);
--> statement-breakpoint
CREATE TABLE "oauth_clients" (
	"client_id" text PRIMARY KEY,
	"client_name" text NOT NULL,
	"client_uri" text,
	"redirect_uris" text[] NOT NULL,
	"registration_type" text NOT NULL,
	"token_endpoint_auth_method" text NOT NULL,
	"client_secret_hash" text,
	"allowed_scopes" text[] NOT NULL,
	"registered_by_ip_hash" text,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_clients_name_check" CHECK (char_length("client_name") BETWEEN 1 AND 128),
	CONSTRAINT "oauth_clients_registration_type_check" CHECK ("registration_type" IN ('dcr', 'allowlisted')),
	CONSTRAINT "oauth_clients_auth_method_check" CHECK ("token_endpoint_auth_method" IN ('none', 'client_secret_post')),
	CONSTRAINT "oauth_clients_redirect_uris_nonempty_check" CHECK (cardinality("redirect_uris") > 0),
	CONSTRAINT "oauth_clients_allowed_scopes_nonempty_check" CHECK (cardinality("allowed_scopes") > 0),
	CONSTRAINT "oauth_clients_allowed_scopes_valid_check" CHECK ("allowed_scopes" <@ ARRAY['scores:read', 'imports:trigger', 'scores:write']::text[]),
	CONSTRAINT "oauth_clients_secret_consistency_check" CHECK (("token_endpoint_auth_method" = 'none' AND "client_secret_hash" IS NULL) OR ("token_endpoint_auth_method" = 'client_secret_post' AND "client_secret_hash" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "oauth_grants" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"scopes" text[] NOT NULL,
	"pinned_save_id" text,
	"resource" text,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_grants_scopes_nonempty_check" CHECK (cardinality("scopes") > 0),
	CONSTRAINT "oauth_grants_scopes_valid_check" CHECK ("scopes" <@ ARRAY['scores:read', 'imports:trigger', 'scores:write']::text[])
);
--> statement-breakpoint
CREATE TABLE "oauth_tokens" (
	"id" text PRIMARY KEY,
	"grant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token_hash" text NOT NULL UNIQUE,
	"refresh_token_hash" text NOT NULL UNIQUE,
	"access_expires_at" timestamp with time zone NOT NULL,
	"refresh_expires_at" timestamp with time zone NOT NULL,
	"rotated_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "oauth_authorization_codes_user_idx" ON "oauth_authorization_codes" ("user_id");--> statement-breakpoint
CREATE INDEX "oauth_authorization_codes_expires_idx" ON "oauth_authorization_codes" ("expires_at");--> statement-breakpoint
CREATE INDEX "oauth_grants_user_idx" ON "oauth_grants" ("user_id");--> statement-breakpoint
CREATE INDEX "oauth_grants_client_idx" ON "oauth_grants" ("client_id");--> statement-breakpoint
CREATE INDEX "oauth_tokens_grant_idx" ON "oauth_tokens" ("grant_id");--> statement-breakpoint
CREATE INDEX "oauth_tokens_user_idx" ON "oauth_tokens" ("user_id");--> statement-breakpoint
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_dNKAO9Tc2g7T_fkey" FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("client_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_pinned_save_id_score_saves_id_fkey" FOREIGN KEY ("pinned_save_id") REFERENCES "score_saves"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_client_id_oauth_clients_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("client_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_pinned_save_id_score_saves_id_fkey" FOREIGN KEY ("pinned_save_id") REFERENCES "score_saves"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_tokens" ADD CONSTRAINT "oauth_tokens_grant_id_oauth_grants_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "oauth_grants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_tokens" ADD CONSTRAINT "oauth_tokens_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;