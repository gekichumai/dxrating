CREATE TABLE "score_playlogs" (
	"id" bigserial PRIMARY KEY,
	"save_id" text NOT NULL,
	"user_id" text NOT NULL,
	"sheet_id" text NOT NULL,
	"played_at" timestamp with time zone NOT NULL,
	"track" smallint,
	"place_name" text,
	"region" text,
	"achievement" integer NOT NULL,
	"dx_score" integer,
	"combo_flag" text,
	"sync_flag" text,
	"fast_count" integer,
	"late_count" integer,
	"provider_record_id" text,
	"playlog_detail" jsonb,
	"source" text NOT NULL,
	"claimed_source" text,
	"fetched_by" text NOT NULL,
	"verification" text NOT NULL,
	"entry_method" text NOT NULL,
	"source_account_id" text,
	"import_job_id" text,
	"raw_payload_sha256" text,
	"fetched_at" timestamp with time zone,
	"revision" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "score_playlogs_dedup_key" UNIQUE NULLS NOT DISTINCT("save_id","sheet_id","played_at","track","achievement"),
	CONSTRAINT "score_playlogs_sheet_id_check" CHECK ("sheet_id" ~ '^dsht_[23456789abcdefghjkmnpqrstvwxyz]{10}$'),
	CONSTRAINT "score_playlogs_track_check" CHECK ("track" IS NULL OR "track" BETWEEN 1 AND 10),
	CONSTRAINT "score_playlogs_region_check" CHECK ("region" IS NULL OR "region" IN ('jp', 'intl', 'cn', '_generic')),
	CONSTRAINT "score_playlogs_achievement_check" CHECK ("achievement" BETWEEN 0 AND 1010000),
	CONSTRAINT "score_playlogs_dx_score_check" CHECK ("dx_score" IS NULL OR "dx_score" >= 0),
	CONSTRAINT "score_playlogs_combo_flag_check" CHECK ("combo_flag" IN ('fc', 'fcp', 'ap', 'app')),
	CONSTRAINT "score_playlogs_sync_flag_check" CHECK ("sync_flag" IN ('fs', 'fsp', 'fsd', 'fsdp', 'sync')),
	CONSTRAINT "score_playlogs_fast_count_check" CHECK ("fast_count" IS NULL OR "fast_count" >= 0),
	CONSTRAINT "score_playlogs_late_count_check" CHECK ("late_count" IS NULL OR "late_count" >= 0),
	CONSTRAINT "score_playlogs_source_check" CHECK ("source" <> 'demo'),
	CONSTRAINT "score_playlogs_claimed_source_check" CHECK ("claimed_source" IS NULL OR lower("claimed_source") <> 'demo'),
	CONSTRAINT "score_playlogs_fetched_by_check" CHECK ("fetched_by" IN ('server', 'client')),
	CONSTRAINT "score_playlogs_verification_check" CHECK ("verification" IN ('verified', 'client_reported', 'user_edited')),
	CONSTRAINT "score_playlogs_entry_method_check" CHECK ("entry_method" IN ('import', 'typed', 'keypad', 'photo', 'file', 'migration')),
	CONSTRAINT "score_playlogs_verified_check" CHECK ("verification" <> 'verified' OR ("fetched_by" = 'server' AND "import_job_id" IS NOT NULL AND "raw_payload_sha256" IS NOT NULL AND "fetched_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "score_saves" ADD COLUMN "playlog_revision" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "score_playlogs_cursor_idx" ON "score_playlogs" ("save_id","revision");--> statement-breakpoint
CREATE INDEX "score_playlogs_recent_idx" ON "score_playlogs" ("save_id","played_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "score_playlogs_user_idx" ON "score_playlogs" ("user_id");--> statement-breakpoint
ALTER TABLE "score_playlogs" ADD CONSTRAINT "score_playlogs_save_id_score_saves_id_fkey" FOREIGN KEY ("save_id") REFERENCES "score_saves"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "score_playlogs" ADD CONSTRAINT "score_playlogs_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;