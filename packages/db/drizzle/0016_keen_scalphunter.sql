ALTER TABLE "gbs" ADD COLUMN "order_fee_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "gbs" ADD COLUMN "checkout_fields" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "extra_fields" jsonb;