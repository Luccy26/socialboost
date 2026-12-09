CREATE TABLE payment_methods (
  method TEXT PRIMARY KEY,
  account_name TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN payment_account_name TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN payment_account_number TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN payment_bank_name TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE advertiser_topups ADD COLUMN account_name TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE advertiser_topups ADD COLUMN account_number TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE advertiser_topups ADD COLUMN bank_name TEXT NOT NULL DEFAULT '';
