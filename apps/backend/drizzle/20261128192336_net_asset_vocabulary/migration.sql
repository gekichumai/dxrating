CREATE TABLE "net_asset_vocabulary" (
	"id" text PRIMARY KEY,
	"kind" text NOT NULL,
	"source_key" text NOT NULL,
	"source_url" text NOT NULL,
	"cdn_path" text,
	"resolved_by" text,
	"resolved_at" timestamp with time zone,
	"match_attempted_at" timestamp with time zone,
	"seen_count" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "net_asset_vocabulary_id_check" CHECK ("id" ~ '^dpa_[a-z0-9]{16}$'),
	CONSTRAINT "net_asset_vocabulary_kind_check" CHECK ("kind" IN ('icon', 'plate')),
	CONSTRAINT "net_asset_vocabulary_source_key_check" CHECK ("source_key" ~ '^[A-Za-z0-9_-]{1,64}$'),
	CONSTRAINT "net_asset_vocabulary_source_url_check" CHECK ("source_url" ~ '^https://(maimaidx\.jp|maimaidx-eng\.com)/maimai-mobile/img/(Icon|NamePlate)/[A-Za-z0-9_-]{1,64}\.png$'),
	CONSTRAINT "net_asset_vocabulary_cdn_path_check" CHECK ("cdn_path" ~ '^assetbundle/[a-z0-9_-]+/[A-Za-z0-9_-]+\.png$'),
	CONSTRAINT "net_asset_vocabulary_resolved_by_check" CHECK ("resolved_by" IN ('index', 'operator_match', 'operator_upload', 'manual')),
	CONSTRAINT "net_asset_vocabulary_resolution_check" CHECK (("cdn_path" IS NULL) = ("resolved_by" IS NULL) AND ("cdn_path" IS NULL) = ("resolved_at" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "net_asset_vocabulary_source_key" ON "net_asset_vocabulary" ("kind","source_key");--> statement-breakpoint
CREATE INDEX "net_asset_vocabulary_unresolved" ON "net_asset_vocabulary" ("first_seen_at") WHERE "cdn_path" IS NULL;