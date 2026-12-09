ALTER TABLE settings ADD COLUMN support_telegram_seeded INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE settings
   SET support_telegram_url = CASE
         WHEN support_telegram_url = '' THEN 'https://t.me/socialboostind'
         ELSE support_telegram_url END,
       support_telegram_seeded = 1
 WHERE id = 1 AND support_telegram_seeded = 0;
