ALTER TABLE "testing_entries" DROP CONSTRAINT "testing_entries_account";--> statement-breakpoint
ALTER TABLE "testing_entries" ADD COLUMN "kind" text DEFAULT 'join' NOT NULL;--> statement-breakpoint
ALTER TABLE "testings" ADD COLUMN "settled_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "testing_entries_account" ON "testing_entries" USING btree ("testing_id","account_id") WHERE "testing_entries"."kind" = 'join';