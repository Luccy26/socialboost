-- Automatic email verification via Brevo: store only the SHA-256 hash of
-- the verification token, its expiry, and the last-send timestamp (used
-- for the resend cooldown). Empty/0 = no pending verification, so every
-- existing account keeps working unchanged; manual admin verification in
-- Panel Admin remains available as a fallback.
ALTER TABLE users ADD COLUMN email_verify_token_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN email_verify_expires_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN email_verify_sent_at INTEGER NOT NULL DEFAULT 0;
