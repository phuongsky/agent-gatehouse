import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { query, run, runCount } from "../db.js";
import { config } from "../config.js";
import { assertProjectAllowed } from "../security.js";
import { validateExecutionPackage, normalizeRelativePath, sha256 } from "./package-validator.js";
import { applyOperations } from "./apply-operations.js";
import { createWorktree, capture, applyApproved, discard, headCommit } from "./worktree.js";

const now = () => new Date().toISOString();
const audit = (type: string, details: unknown) =>
  run("INSERT INTO audit_events(event_type,actor,details_json,created_at) VALUES(?,?,?,?)",
    [type, "local-user", JSON.stringify(details), now()]);

const EXEC_TTL_MS = 60 * 60 * 1000;       // package expires after 60 minutes
const DIFF_APPROVAL_MAX_AGE_MS = 15 * 60 * 1000; // diff approval usable for 15 minutes

type ExecutionRow = {
  id: string; task_id: string; project_id: string; plan_approval_id: string;
  base_commit: string; scope_json: string; status: string;
  worktree_path: string | null; tip_commit: string | null; diff_hash: string | null;
  diff_text: string | null; diff_approval_id: string | null; expires_at: string;
};

const getExecution = (id: string): ExecutionRow => {
  const row = query<ExecutionRow>("SELECT * FROM executions WHERE id=?", [id])[0];
  if (!row) throw new Error("Execution not found.");
  return row;
};

const assertLevel = (...allowed: Array<typeof config.executorLevel>) => {
  if (!allowed.includes(config.executorLevel)) {
    throw new Error(`Executor level '${config.executorLevel}' does not allow this operation.`);
  }
};

const creating = new Set<string>();
export async function createExecution(approvalId: string, opts: { groupId?: string } = {}) {
  assertLevel("dry-run", "worktree", "apply");
  if (creating.has(approvalId)) throw new Error("This approval is already being used by an execution.");
  creating.add(approvalId);
  try {
    return await createExecutionInner(approvalId, opts);
  } finally {
    creating.delete(approvalId);
  }
}

async function createExecutionInner(approvalId: string, opts: { groupId?: string } = {}) {
  const approval = query<any>("SELECT * FROM approvals WHERE id=?", [approvalId])[0];
  if (!approval) throw new Error("Approval not found.");
  if ((approval.kind ?? "plan") !== "plan" || JSON.parse(approval.scope_json || "{}").mode === "diff") {
    throw new Error("Approval is not a plan approval.");
  }
  if (approval.status !== "approved") throw new Error("Approval must be approved before preparing an execution.");
  // One plan approval normally backs exactly one execution. A fan-out group may share it, but only
  // within that group: every existing execution for this approval must belong to the same groupId.
  const existing = query<{ group_id: string | null }>("SELECT group_id FROM executions WHERE plan_approval_id=?", [approvalId]);
  if (existing.length && (!opts.groupId || !existing.every(e => e.group_id === opts.groupId))) {
    throw new Error("This approval is already used by an execution.");
  }
  const task = query<any>("SELECT * FROM tasks WHERE id=?", [approval.task_id])[0];
  if (!task) throw new Error("Task not found.");
  if (!task.project_id) throw new Error("Task has no project; executions require a registered project.");
  const project = query<any>("SELECT * FROM projects WHERE id=?", [task.project_id])[0];
  if (!project) throw new Error("Project not found.");
  assertProjectAllowed(project.root_path);
  if (!fs.existsSync(path.join(project.root_path, ".git"))) {
    throw new Error("Project root is not a git repository.");
  }
  const baseCommit = await headCommit(project.root_path);
  const id = randomUUID();
  const scope = JSON.parse(approval.scope_json) as { files: string[] };
  let worktreePath: string | null = null;
  if (config.executorLevel !== "dry-run") {
    worktreePath = await createWorktree(project.root_path, config.dataDir, id, baseCommit);
  }
  run(`INSERT INTO executions(id,task_id,project_id,plan_approval_id,base_commit,scope_json,status,worktree_path,created_at,updated_at,expires_at,group_id)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, task.id, project.id, approvalId, baseCommit, approval.scope_json, "prepared",
     worktreePath, now(), now(), new Date(Date.now() + EXEC_TTL_MS).toISOString(), opts.groupId ?? null]);
  audit("execution.prepared", { id, taskId: task.id, projectId: project.id, baseCommit, files: scope.files });
  return { id, status: "prepared", worktreePath };
}

export async function captureExecution(execId: string) {
  assertLevel("worktree", "apply");
  const exec = getExecution(execId);
  if (exec.status !== "prepared") throw new Error("Execution is not in 'prepared' state.");
  if (new Date(exec.expires_at).getTime() < Date.now()) throw new Error("Execution has expired.");
  if (!exec.worktree_path) throw new Error("Execution has no worktree (dry-run level).");
  const scope = JSON.parse(exec.scope_json) as { files: string[] };
  const result = await capture(exec.worktree_path, exec.base_commit, scope.files);
  const diffApprovalId = randomUUID();
  run(`INSERT INTO approvals(id,task_id,plan_hash,scope_json,status,created_at,kind) VALUES(?,?,?,?,?,?,?)`,
    [diffApprovalId, exec.task_id, result.diffHash, JSON.stringify({ files: result.files, mode: "diff" }), "pending", now(), "diff"]);
  run(`UPDATE executions SET status='captured',tip_commit=?,diff_hash=?,diff_text=?,diff_approval_id=?,updated_at=? WHERE id=?`,
    [result.tip, result.diffHash, result.diff, diffApprovalId, now(), execId]);
  audit("execution.captured", { id: execId, tip: result.tip, diffHash: result.diffHash, files: result.files, diffApprovalId });
  return { diffApprovalId, diffHash: result.diffHash, files: result.files };
}

/** Take a captured result back to 'prepared' so another agent can improve it. The old diff approval is voided. */
export async function reopenExecution(execId: string) {
  assertLevel("worktree", "apply");
  const exec = getExecution(execId);
  if (exec.status !== "captured") throw new Error("Only a captured execution can be reopened.");
  if (!exec.worktree_path) throw new Error("Execution has no worktree.");
  if (new Date(exec.expires_at).getTime() < Date.now()) throw new Error("Execution has expired.");
  if (exec.diff_approval_id) run("UPDATE approvals SET status='superseded',decided_at=? WHERE id=? AND status IN ('pending','approved')", [now(), exec.diff_approval_id]);
  run("UPDATE executions SET status='prepared',diff_hash=NULL,diff_text=NULL,diff_approval_id=NULL,updated_at=? WHERE id=?", [now(), execId]);
  audit("execution.reopened", { id: execId, previousDiffHash: exec.diff_hash, previousApproval: exec.diff_approval_id });
}

export async function applyExecution(execId: string, confirmDiffHash?: string) {
  assertLevel("apply");
  const exec = getExecution(execId);
  if (exec.status !== "captured") throw new Error("Execution must be captured before applying.");
  if (!exec.diff_approval_id || !exec.tip_commit || !exec.diff_hash) throw new Error("Execution has no captured diff.");
  if (confirmDiffHash !== exec.diff_hash) throw new Error("confirmDiffHash does not match the captured diff; merge is a separate explicit action.");
  const approval = query<any>("SELECT * FROM approvals WHERE id=?", [exec.diff_approval_id])[0];
  if (!approval) throw new Error("Diff approval not found.");
  if (approval.status !== "approved") throw new Error("Diff must be approved before applying.");
  if (!approval.decided_at || Date.now() - new Date(approval.decided_at as string).getTime() > DIFF_APPROVAL_MAX_AGE_MS) {
    throw new Error("Diff approval is too old; capture and approve again.");
  }
  const project = query<any>("SELECT * FROM projects WHERE id=?", [exec.project_id])[0];
  if (!project) throw new Error("Project not found.");
  assertProjectAllowed(project.root_path);
  await applyApproved(project.root_path, execId, exec.base_commit, exec.tip_commit, exec.diff_hash);
  run("UPDATE executions SET status='applied',updated_at=? WHERE id=?", [now(), execId]);
  audit("execution.applied", { id: execId, tip: exec.tip_commit, diffHash: exec.diff_hash });
  await discard(project.root_path, config.dataDir, execId);
  run("UPDATE executions SET worktree_path=NULL,updated_at=? WHERE id=?", [now(), execId]);
  return { status: "applied" as const };
}

export async function discardExecution(execId: string) {
  assertLevel("dry-run", "worktree", "apply");
  const exec = getExecution(execId);
  if (exec.status === "applied") throw new Error("Applied executions cannot be discarded.");
  const project = query<any>("SELECT * FROM projects WHERE id=?", [exec.project_id])[0];
  if (project) await discard(project.root_path, config.dataDir, execId);
  run("UPDATE executions SET status='discarded',worktree_path=NULL,updated_at=? WHERE id=?", [now(), execId]);
  audit("execution.discarded", { id: execId });
  return { status: "discarded" as const };
}

/** Janitor entry point: expire and clean up executions past their deadline. */
export async function expireStale() {
  const stale = query<ExecutionRow>(
    "SELECT * FROM executions WHERE status IN ('prepared','captured') AND expires_at < ?", [now()]);
  for (const row of stale) {
    try {
      const project = query<any>("SELECT * FROM projects WHERE id=?", [row.project_id])[0];
      if (project) await discard(project.root_path, config.dataDir, row.id);
      run("UPDATE executions SET status='expired',worktree_path=NULL,updated_at=? WHERE id=?", [now(), row.id]);
      audit("execution.expired", { id: row.id });
    } catch (e) {
      audit("execution.expired_failed", { id: row.id, error: String(e) });
    }
  }
  return stale.length;
}
/** Validate an agent-supplied package and apply its file operations inside the execution's worktree only. */
export async function submitPackage(execId: string, input: unknown) {
  assertLevel("worktree", "apply");
  const exec = getExecution(execId);
  if (exec.status !== "prepared") throw new Error("Execution is not in 'prepared' state.");
  if (new Date(exec.expires_at).getTime() < Date.now()) throw new Error("Execution has expired.");
  if (!exec.worktree_path) throw new Error("Execution has no worktree (dry-run level).");
  if ((exec as any).package_sha256) throw new Error("A package was already applied to this execution.");
  const pkg = validateExecutionPackage(input, { maxOperations: config.executorMaxOperations, maxFileBytes: config.executorMaxFileBytes });
  if (pkg.taskId !== exec.task_id || pkg.projectId !== exec.project_id || pkg.planApprovalId !== exec.plan_approval_id) {
    throw new Error("Package does not match this execution (task, project or plan approval).");
  }
  if (pkg.baseCommit.toLowerCase() !== exec.base_commit.toLowerCase()) throw new Error("Package baseCommit does not match the execution.");
  const scope = new Set((JSON.parse(exec.scope_json) as { files: string[] }).files.map(f => normalizeRelativePath(f).toLowerCase()));
  for (const op of pkg.operations) {
    if (!scope.has(op.path.toLowerCase())) throw new Error(`Path outside approved plan scope: ${op.path}`);
  }
  const hash = sha256(JSON.stringify(pkg));
  // Claim the package slot first so concurrent submissions cannot both apply.
  if (runCount("UPDATE executions SET package_sha256=? WHERE id=? AND package_sha256 IS NULL AND status='prepared'", [hash, execId]) !== 1) {
    throw new Error("A package was already applied to this execution.");
  }
  await applyOperations(exec.worktree_path, pkg.operations);
  audit("execution.package_applied", { id: execId, packageId: pkg.packageId, packageSha256: hash, files: pkg.operations.map(o => o.path), agent: pkg.requestedByAgent });
  return { packageSha256: hash, applied: pkg.operations.length };
}
