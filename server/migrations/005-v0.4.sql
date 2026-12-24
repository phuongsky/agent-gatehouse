CREATE TABLE IF NOT EXISTS dispatches (
  id TEXT PRIMARY KEY,
  execution_id TEXT NOT NULL,
  target TEXT NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  output TEXT,
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  execution_id TEXT NOT NULL,
  diff_hash TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  verdict TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dispatches_exec ON dispatches(execution_id);
CREATE INDEX IF NOT EXISTS idx_reviews_exec ON reviews(execution_id);
