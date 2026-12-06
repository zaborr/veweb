ALTER TABLE "accounts" ADD COLUMN "last_admin_digest_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "reminder_sent_at" timestamp with time zone;