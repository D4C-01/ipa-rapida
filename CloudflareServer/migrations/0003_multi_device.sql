-- PRO 2.2: multiple phones per KEY, preserving old single-device licenses.
ALTER TABLE licenses ADD COLUMN max_devices INTEGER NOT NULL DEFAULT 1 CHECK(max_devices BETWEEN 1 AND 20);
CREATE TABLE IF NOT EXISTS license_devices (
  license_id TEXT NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
  device_code TEXT NOT NULL,
  session_hash TEXT UNIQUE,
  activated_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  PRIMARY KEY(license_id,device_code)
);
CREATE INDEX IF NOT EXISTS idx_license_devices_session ON license_devices(session_hash);
-- Existing activations/sessions keep working after deployment.
INSERT OR IGNORE INTO license_devices(license_id,device_code,session_hash,activated_at,last_seen_at)
SELECT id,device_code,session_hash,COALESCE(activated_at,created_at),last_seen_at
FROM licenses WHERE device_code IS NOT NULL;
