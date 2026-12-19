CREATE TABLE "maishift_oauth_states" (
	"id" bigserial PRIMARY KEY,
	"state" text NOT NULL UNIQUE,
	"user_id" text NOT NULL,
	"code_verifier" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "maishift_oauth_tokens" (
	"user_id" text PRIMARY KEY,
	"access_token" text NOT NULL,
	"refresh_token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"scope" text NOT NULL,
	"handle" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maishift_oauth_states" ADD CONSTRAINT "maishift_oauth_states_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "maishift_oauth_tokens" ADD CONSTRAINT "maishift_oauth_tokens_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "score_import_jobs" DROP CONSTRAINT "score_import_jobs_source_check", ADD CONSTRAINT "score_import_jobs_source_check" CHECK ("source" IN ('maimai-net-jp', 'maimai-net-intl', 'lxns', 'diving-fish', 'maishift-jp', 'maishift-intl', 'aqua-dx', 'mu-net', 'aqua-sqlite', 'dxrating-json', 'legacy-local'));--> statement-breakpoint
ALTER TABLE "score_import_jobs" DROP CONSTRAINT "score_import_jobs_source_account_kind_check", ADD CONSTRAINT "score_import_jobs_source_account_kind_check" CHECK ("source_account_kind" IN ('friend_code', 'lxns_friend_code', 'df_username', 'df_qq', 'segaid_hash', 'claimed', 'maishift_handle'));