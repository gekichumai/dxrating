CREATE TABLE "app_update_policies" (
	"platform" text PRIMARY KEY,
	"latest_version" text,
	"minimum_version" text,
	"store_url" text,
	"summary" jsonb DEFAULT '{}' NOT NULL,
	"changelog_markdown" jsonb DEFAULT '{}' NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_update_policies_platform_check" CHECK ("platform" ~ '^[a-z][a-z0-9_-]{0,31}$')
);
