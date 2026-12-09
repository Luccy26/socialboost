ALTER TABLE settings ADD COLUMN support_telegram_url TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE tickets ADD COLUMN category TEXT NOT NULL DEFAULT 'lainnya';
--> statement-breakpoint
ALTER TABLE tickets ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE tickets SET updated_at = created_at WHERE updated_at = 0;
--> statement-breakpoint
CREATE TABLE ticket_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL,
  sender_user_id INTEGER,
  sender_role TEXT NOT NULL DEFAULT 'user',
  sender_name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX ticket_messages_ticket_id_idx ON ticket_messages (ticket_id, id);
