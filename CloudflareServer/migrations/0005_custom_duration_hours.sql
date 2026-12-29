-- PRO 2.4 - optional custom duration; no table rebuild, no lost keys/sessions.
-- Legacy plan CHECK is preserved. For custom keys the plan column contains 1D
-- and this column holds the ACTUAL duration in hours. The API returns CUSTOM.
ALTER TABLE licenses ADD COLUMN custom_duration_hours INTEGER DEFAULT NULL
  CHECK(custom_duration_hours IS NULL OR (custom_duration_hours BETWEEN 1 AND 876023));
