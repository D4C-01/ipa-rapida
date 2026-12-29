-- CLOUD PATCH PRO: only metadata and SHA-256 in D1, binary packages in private R2.
-- This migration does not change licenses, tokens or existing patch settings.
CREATE TABLE IF NOT EXISTS cloud_patches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))
);
CREATE INDEX IF NOT EXISTS idx_cloud_patches_active ON cloud_patches(enabled,updated_at DESC);
