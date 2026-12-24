CREATE TABLE IF NOT EXISTS autopilot (
  task_id TEXT PRIMARY KEY,
  plan_approval_id TEXT,
  execution_id TEXT,
  target TEXT,
  reviewer TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL
);
