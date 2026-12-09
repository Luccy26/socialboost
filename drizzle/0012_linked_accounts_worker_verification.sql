CREATE TABLE IF NOT EXISTS linked_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  platform TEXT NOT NULL,
  username TEXT NOT NULL,
  proof_image TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  admin_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  reviewed_by INTEGER
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS linked_accounts_user_platform_idx ON linked_accounts (user_id, platform, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS linked_accounts_status_idx ON linked_accounts (status, id);
--> statement-breakpoint
ALTER TABLE completions ADD COLUMN linked_account_id INTEGER;
--> statement-breakpoint
ALTER TABLE completions ADD COLUMN linked_username TEXT NOT NULL DEFAULT '';
