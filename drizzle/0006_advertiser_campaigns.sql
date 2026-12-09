ALTER TABLE users ADD COLUMN advertiser_balance INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN campaign_id INTEGER;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN topup_instructions TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE campaign_services (
  service_key TEXT PRIMARY KEY,
  price_per_1000 INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  service_key TEXT NOT NULL,
  platform TEXT NOT NULL,
  target_url TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  fulfilled INTEGER NOT NULL DEFAULT 0,
  price_per_1000 INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  reward_per_unit INTEGER NOT NULL,
  total_cost INTEGER NOT NULL,
  refunded_amount INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
--> statement-breakpoint
CREATE TABLE advertiser_topups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  method TEXT NOT NULL,
  proof TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER
);
--> statement-breakpoint
CREATE TABLE advertiser_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  description TEXT NOT NULL,
  campaign_id INTEGER,
  created_at INTEGER NOT NULL
);
