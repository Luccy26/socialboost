CREATE TABLE settings (
  id INTEGER PRIMARY KEY,
  min_withdraw INTEGER NOT NULL DEFAULT 10000
);
--> statement-breakpoint
INSERT OR IGNORE INTO settings (id, min_withdraw) VALUES (1, 10000);
--> statement-breakpoint
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
--> statement-breakpoint
ALTER TABLE users ADD COLUMN referral_bonus_paid INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE users SET referral_bonus_paid = 1
WHERE referred_by IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM completions
    WHERE completions.user_id = users.id AND completions.status = 'approved'
  );
--> statement-breakpoint
UPDATE withdrawals SET status = 'completed' WHERE status = 'approved';
--> statement-breakpoint
CREATE UNIQUE INDEX completions_one_active_per_task
  ON completions (user_id, task_id)
  WHERE status != 'rejected';
