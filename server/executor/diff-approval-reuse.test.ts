import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";
import { git } from "./git.js";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-reuse-"));
const project = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-reuse-proj-"));
process.env.HACC_DATA_DIR = dataDir;
process.env.HACC_ALLOWED_PROJECT_ROOTS = project;
process.env.HACC_EXECUTOR = "apply";
const { initDb, query, run } = await import("../db.js");
const { createTask, createApproval, decideApproval } = await import("../orchestrator.js");
const { createExecution, captureExecution } = await import("./executions.js");

beforeAll(async () => {
  await git(project, ["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(project, "a.txt"), "one\n");
  await git(project, ["add", "-A"]);
  await git(project, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]);
  await initDb();
  run("INSERT INTO projects(id,name,root_path,created_at,updated_at) VALUES(?,?,?,?,?)",
    ["p1", "demo", project, new Date().toISOString(), new Date().toISOString()]);
});

describe("approval kinds", () => {
  it("a diff approval cannot be used to prepare a new execution", async () => {
    const taskId = createTask("t", "change a.txt");
    run("UPDATE tasks SET project_id='p1' WHERE id=?", [taskId]);
    const plan = createApproval(taskId, "edit a", ["a.txt"]);
    decideApproval(plan.id, true);
    const exec = await createExecution(plan.id);
    const wt = query<any>("SELECT worktree_path FROM executions WHERE id=?", [exec.id])[0]!.worktree_path as string;
    fs.writeFileSync(path.join(wt, "a.txt"), "two\n");
    const cap = await captureExecution(exec.id);
    decideApproval(cap.diffApprovalId, true, cap.diffHash);
    expect(query<any>("SELECT kind FROM approvals WHERE id=?", [cap.diffApprovalId])[0]!.kind).toBe("diff");
    await expect(createExecution(cap.diffApprovalId)).rejects.toThrow(/plan approval/i);
  });
});
