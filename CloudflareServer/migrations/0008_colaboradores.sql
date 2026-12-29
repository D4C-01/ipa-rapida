-- DARK RESET: cuentas delegadas con permisos de solo emision de licencias.
-- No modifica licencias ni sesiones anteriores.
CREATE TABLE IF NOT EXISTS colaboradores (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  session_version INTEGER NOT NULL DEFAULT 1,
  quota INTEGER NOT NULL DEFAULT 10 CHECK (quota BETWEEN 1 AND 10000),
  max_days INTEGER NOT NULL DEFAULT 30 CHECK (max_days IN (1,7,30,90)),
  max_devices INTEGER NOT NULL DEFAULT 1 CHECK (max_devices BETWEEN 1 AND 3),
  allow_lifetime INTEGER NOT NULL DEFAULT 0 CHECK (allow_lifetime IN (0,1)),
  created_at INTEGER NOT NULL
);
ALTER TABLE licenses ADD COLUMN colaborador_id TEXT REFERENCES colaboradores(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_licenses_colaborador ON licenses(colaborador_id,created_at DESC);
