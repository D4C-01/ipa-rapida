-- Add optional encrypted backup for NEW license keys only.
-- Existing hash-only licenses retain their data and cannot be decrypted.
ALTER TABLE licenses ADD COLUMN key_encrypted TEXT;
