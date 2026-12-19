CREATE TABLE "personal_access_tokens" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"token_prefix" text NOT NULL,
	"token_hash" text NOT NULL UNIQUE,
	"scopes" text[] NOT NULL,
	"pinned_save_id" text,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_access_tokens_name_check" CHECK (char_length("name") BETWEEN 1 AND 64),
	CONSTRAINT "personal_access_tokens_scopes_nonempty_check" CHECK (cardinality("scopes") > 0),
	CONSTRAINT "personal_access_tokens_scopes_valid_check" CHECK ("scopes" <@ ARRAY['scores:read', 'imports:trigger', 'scores:write']::text[])
);
--> statement-breakpoint
CREATE INDEX "personal_access_tokens_user_idx" ON "personal_access_tokens" ("user_id");--> statement-breakpoint
ALTER TABLE "personal_access_tokens" ADD CONSTRAINT "personal_access_tokens_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "personal_access_tokens" ADD CONSTRAINT "personal_access_tokens_pinned_save_id_score_saves_id_fkey" FOREIGN KEY ("pinned_save_id") REFERENCES "score_saves"("id") ON DELETE CASCADE;