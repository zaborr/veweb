CREATE TABLE "access_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"gb_id" uuid,
	"account_id" uuid NOT NULL,
	"note" text,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_entries_key" UNIQUE NULLS NOT DISTINCT("kind","gb_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "gb_admins" (
	"gb_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gb_admins_gb_id_account_id_pk" PRIMARY KEY("gb_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "gbs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"visibility" text DEFAULT 'visible' NOT NULL,
	"private_mode" boolean DEFAULT false NOT NULL,
	"closes_at" timestamp with time zone,
	"min_units" integer,
	"terms" text DEFAULT '' NOT NULL,
	"terms_version" integer DEFAULT 1 NOT NULL,
	"auto_cancel_hours" integer DEFAULT 72 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gbs_slug_format" CHECK ("gbs"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "gbs_min_units" CHECK ("gbs"."min_units" is null or "gbs"."min_units" > 0)
);
--> statement-breakpoint
ALTER TABLE "access_entries" ADD CONSTRAINT "access_entries_gb_id_gbs_id_fk" FOREIGN KEY ("gb_id") REFERENCES "public"."gbs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_entries" ADD CONSTRAINT "access_entries_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_entries" ADD CONSTRAINT "access_entries_added_by_accounts_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gb_admins" ADD CONSTRAINT "gb_admins_gb_id_gbs_id_fk" FOREIGN KEY ("gb_id") REFERENCES "public"."gbs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gb_admins" ADD CONSTRAINT "gb_admins_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gb_admins" ADD CONSTRAINT "gb_admins_added_by_accounts_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gbs" ADD CONSTRAINT "gbs_created_by_accounts_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_entries_account_idx" ON "access_entries" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "gb_admins_account_idx" ON "gb_admins" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "gbs_slug_key" ON "gbs" USING btree ("slug");