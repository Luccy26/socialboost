ALTER TABLE payment_methods ADD COLUMN qr_image TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN payment_qr_image TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE advertiser_topups ADD COLUMN qr_image TEXT NOT NULL DEFAULT '';
