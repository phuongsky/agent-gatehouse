CREATE TABLE IF NOT EXISTS maestro_snapshots (
  id TEXT PRIMARY KEY,
  session_ref TEXT NOT NULL,
  raw_status TEXT,
  status TEXT NOT NULL DEFAULT 'unknown',
  data_json TEXT,
  source_mtime TEXT NOT NULL,
  captured_at TEXT NOT NULL
);