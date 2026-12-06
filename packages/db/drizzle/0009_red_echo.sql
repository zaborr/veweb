ALTER TABLE "categories" ADD COLUMN "name_en" text;--> statement-breakpoint
ALTER TABLE "gbs" ADD COLUMN "name_en" text;--> statement-breakpoint
ALTER TABLE "gbs" ADD COLUMN "description_en" text;--> statement-breakpoint
ALTER TABLE "gbs" ADD COLUMN "terms_en" text;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "product_name_en" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "name_en" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "description_en" text;