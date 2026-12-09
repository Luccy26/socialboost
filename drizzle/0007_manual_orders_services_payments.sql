ALTER TABLE settings ADD COLUMN services_seeded INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE advertiser_transactions ADD COLUMN order_id INTEGER;
--> statement-breakpoint
CREATE TABLE services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_per_1000 INTEGER NOT NULL,
  min_quantity INTEGER NOT NULL DEFAULT 10,
  max_quantity INTEGER NOT NULL DEFAULT 100000,
  target_hint TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  fulfillment_type TEXT NOT NULL DEFAULT 'manual',
  provider_id TEXT,
  provider_service_id TEXT,
  provider_price_per_1000 INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  service_id INTEGER,
  service_slug TEXT NOT NULL,
  service_name TEXT NOT NULL,
  platform TEXT NOT NULL,
  target_url TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  price_per_1000 INTEGER NOT NULL,
  total_price INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'awaiting_payment',
  payment_method TEXT,
  payment_proof TEXT NOT NULL DEFAULT '',
  payment_submitted_at INTEGER,
  payment_verified_at INTEGER,
  payment_verified_by INTEGER,
  admin_note TEXT NOT NULL DEFAULT '',
  refund_amount INTEGER NOT NULL DEFAULT 0,
  refund_method TEXT,
  refund_note TEXT NOT NULL DEFAULT '',
  refunded_at INTEGER,
  fulfillment_type TEXT NOT NULL DEFAULT 'manual',
  provider_id TEXT,
  provider_order_id TEXT,
  provider_status TEXT,
  provider_charge INTEGER,
  start_count INTEGER,
  remains INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
);
--> statement-breakpoint
CREATE TABLE order_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  method TEXT NOT NULL,
  amount INTEGER NOT NULL,
  proof TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  gateway TEXT,
  gateway_reference TEXT,
  verified_by INTEGER,
  verified_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE order_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_user_id INTEGER,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
