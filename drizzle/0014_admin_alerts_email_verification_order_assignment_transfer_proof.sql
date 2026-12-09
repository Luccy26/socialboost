ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE users SET email_verified = 1;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN email_verification_seeded INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE withdrawals ADD COLUMN transfer_proof TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN order_id INTEGER;
--> statement-breakpoint
UPDATE services SET max_quantity = 10000 WHERE max_quantity > 10000;
