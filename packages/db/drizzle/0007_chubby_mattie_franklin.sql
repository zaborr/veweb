CREATE TABLE "testing_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"testing_id" uuid NOT NULL,
	"account_id" uuid,
	"order_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"extra_cents" integer DEFAULT 0 NOT NULL,
	"volunteer" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "testing_entries_account" UNIQUE("testing_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "testing_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"testing_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "testings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gb_id" uuid NOT NULL,
	"product_id" uuid,
	"title" text NOT NULL,
	"lab_name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"fee_cents" integer NOT NULL,
	"fee_mode" text DEFAULT 'optional' NOT NULL,
	"tiers" jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"draw" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "testings_fee" CHECK ("testings"."fee_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "testing_entries" ADD CONSTRAINT "testing_entries_testing_id_testings_id_fk" FOREIGN KEY ("testing_id") REFERENCES "public"."testings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "testing_entries" ADD CONSTRAINT "testing_entries_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "testing_entries" ADD CONSTRAINT "testing_entries_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "testing_reports" ADD CONSTRAINT "testing_reports_testing_id_testings_id_fk" FOREIGN KEY ("testing_id") REFERENCES "public"."testings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "testing_reports" ADD CONSTRAINT "testing_reports_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "testings" ADD CONSTRAINT "testings_gb_id_gbs_id_fk" FOREIGN KEY ("gb_id") REFERENCES "public"."gbs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "testings" ADD CONSTRAINT "testings_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "testing_entries_order_idx" ON "testing_entries" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "testing_reports_testing_idx" ON "testing_reports" USING btree ("testing_id");--> statement-breakpoint
CREATE INDEX "testings_gb_idx" ON "testings" USING btree ("gb_id");