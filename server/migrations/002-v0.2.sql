ALTER TABLE approvals ADD COLUMN kind TEXT NOT NULL DEFAULT 'plan';
ALTER TABLE tasks ADD COLUMN maestro_session_ref TEXT;

CREATE TABLE IF NOT EXISTS executions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  plan_approval_id TEXT NOT NULL UNIQUE,
  base_commit TEXT NOT NULL,
  scope_json TEXT NOT NULL,
  status TEXT NOT NULL,
  worktree_path TEXT,
  tip_commit TEXT,
  diff_hash TEXT,
  diff_text TEXT,
  diff_approval_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY(task_id) REFERENCES tasks(id),
  FOREIGN KEY(project_id) REFERENCES projects(id)
);