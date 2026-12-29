-- 2.7: Support raw binary payloads for the six native patch slots.
-- Existing records stay ekpatch and all licenses/sessions stay unchanged.
ALTER TABLE cloud_patches ADD COLUMN payload_format TEXT NOT NULL DEFAULT 'ekpatch'
  CHECK(payload_format IN ('ekpatch','raw'));
