-- A fan-out group may run several worktrees from one approved plan, so plan_approval_id can no longer be UNIQUE.
-- The "one approval, one execution" rule outside a group is enforced in createExecution.
CREATE TABLE executions_new (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  plan_approval_id TEXT NOT NULL,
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
  package_sha256 TEXT,
  group_id TEXT,
  FOREIGN KEY(task_id) REFERENCES tasks(id),
  FOREIGN KEY(project_id) REFERENCES projects(id)
);
INSERT INTO executions_new(id,task_id,project_id,plan_approval_id,base_commit,scope_json,status,worktree_path,tip_commit,diff_hash,diff_text,diff_approval_id,created_at,updated_at,expires_at,package_sha256)
  SELECT id,task_id,project_id,plan_approval_id,base_commit,scope_json,status,worktree_path,tip_commit,diff_hash,diff_text,diff_approval_id,created_at,updated_at,expires_at,package_sha256 FROM executions;
DROP TABLE executions;
ALTER TABLE executions_new RENAME TO executions;
CREATE INDEX IF NOT EXISTS idx_executions_plan ON executions(plan_approval_id);
