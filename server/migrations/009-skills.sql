CREATE TABLE IF NOT EXISTS task_skills (
  task_id TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  name TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (task_id, skill_id)
);
