PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL CHECK (plan IN ('1D','7D','30D','90D','LIFETIME')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  device_code TEXT,
  activated_at INTEGER,
  last_seen_at INTEGER,
  session_hash TEXT UNIQUE,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_licenses_created ON licenses(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_licenses_expiry ON licenses(expires_at);
CREATE INDEX IF NOT EXISTS idx_licenses_device ON licenses(device_code);
CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  license_id TEXT,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_recent ON audit_events(created_at DESC);
CREATE TABLE IF NOT EXISTS rate_limits (
  fingerprint TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  period INTEGER NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(fingerprint, endpoint, period)
);
