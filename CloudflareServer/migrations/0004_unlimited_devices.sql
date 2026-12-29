-- PRO 2.3: unlimited devices without rebuilding the existing licenses table.
-- The legacy max_devices column has a CHECK(1..20); unlimited_devices=1 bypasses the finite quota.
-- 0 in the administrator API represents unlimited; the stored max_devices stays within the old CHECK.
ALTER TABLE licenses ADD COLUMN unlimited_devices INTEGER NOT NULL DEFAULT 0 CHECK(unlimited_devices IN (0,1));
