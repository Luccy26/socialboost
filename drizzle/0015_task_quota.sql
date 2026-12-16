-- Admin-set worker quota per task (max Pending+Approved submissions).
-- 0 = unlimited, so every existing task keeps working unchanged.
ALTER TABLE tasks ADD COLUMN quota INTEGER NOT NULL DEFAULT 0;
