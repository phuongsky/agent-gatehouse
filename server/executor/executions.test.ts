import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";
import { git } from "./git.js";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-exec-"));
const project = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-proj-"));
process.env.HACC_DATA_DIR = dataDir;
process.env.HACC_ALLOWED_PROJECT_ROOTS = project;
process.env.HACC_EXECUTOR = "apply";
const { initDb, query, run } = await import("../db.js");
const { createTask, createApproval } = await import("../orchestrator.js");
const { createExecution, captureExecution, applyExecution, submitPackage } = await import("./executions.js");

beforeAll(async () => {
  await git(project, ["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(project, "a.txt"), "one\n");
  await git(project, ["add", "-A"]);
  await git(project, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]);
  await initDb();
  run("INSERT INTO projects(id,name,root_path,created_at,updated_at) VALUES(?,?,?,?,?)",
    ["p1", "demo", project, new Date().toISOString(), new Date().toISOString()]);
});

describe("execution lifecycle", () => {
  it("prepares, captures, approves and applies a scoped change", async () => {
    const taskId = createTask("t", "change a.txt");
    run("UPDATE tasks SET project_id='p1' WHERE id=?", [taskId]);
    const approval = createApproval(taskId, "edit a", ["a.txt"]);
    run("UPDATE approvals SET status='approved' WHERE id=?", [approval.id]);
    const exec = await createExecution(approval.id);
    expect(exec.status).toBe("prepared");
    const row = query<any>("SELECT worktree_path FROM executions WHERE id=?", [exec.id])[0];
    expect(row?.worktree_path).toBeTruthy();
    fs.writeFileSync(path.join(row!.worktree_path as string, "a.txt"), "two\n");
    const cap = await captureExecution(exec.id);
    expect(cap.diffHash).toMatch(/^[0-9a-f]{64}$/);
    // Approve through the real decision path so decided_at is set.
    const { decideApproval } = await import("../orchestrator.js");
    expect(() => decideApproval(cap.diffApprovalId, true)).toThrow(/diffSha256/);
    expect(() => decideApproval(cap.diffApprovalId, true, "0".repeat(64))).toThrow(/diffSha256/);
    decideApproval(cap.diffApprovalId, true, cap.diffHash);
    await expect(applyExecution(exec.id)).rejects.toThrow(/confirmDiffHash/);
    const applied = await applyExecution(exec.id, cap.diffHash);
    expect(applied.status).toBe("applied");
    expect(fs.readFileSync(path.join(project, "a.txt"), "utf8")).toBe("two\n");
  });

  it("refuses prepare when the approval is not approved", async () => {
    const taskId = createTask("t2", "another task here");
    run("UPDATE tasks SET project_id='p1' WHERE id=?", [taskId]);
    const approval = createApproval(taskId, "plan", ["a.txt"]); // still pending
    await expect(createExecution(approval.id)).rejects.toThrow(/approved/i);
  });

  it("refuses a second execution for the same plan approval", async () => {
    const taskId = createTask("t3", "third task here");
    run("UPDATE tasks SET project_id='p1' WHERE id=?", [taskId]);
    const approval = createApproval(taskId, "plan3", ["a.txt"]);
    run("UPDATE approvals SET status='approved' WHERE id=?", [approval.id]);
    await createExecution(approval.id);
    await expect(createExecution(approval.id)).rejects.toThrow(/already/i);
  });

  it("applies an execution package only inside the worktree, once, and within scope", async () => {
    const taskId = createTask("t4", "package task here");
    run("UPDATE tasks SET project_id='p1' WHERE id=?", [taskId]);
    const approval = createApproval(taskId, "plan4", ["a.txt"]);
    run("UPDATE approvals SET status='approved' WHERE id=?", [approval.id]);
    const exec = await createExecution(approval.id);
    const row = query<any>("SELECT base_commit FROM executions WHERE id=?", [exec.id])[0]!;
    const mk = (p: string) => ({
      schemaVersion: "1", packageId: crypto.randomUUID(), taskId, projectId: "p1", planApprovalId: approval.id,
      baseCommit: row.base_commit, createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 600_000).toISOString(), summary: "s", requestedByAgent: "test",
      operations: [{ kind: "write_file", path: p, content: "pkg\n" }]
    });
    await expect(submitPackage(exec.id, mk("other.txt"))).rejects.toThrow(/scope/i);
    await expect(submitPackage(exec.id, { ...mk("a.txt"), baseCommit: "b".repeat(40) })).rejects.toThrow(/baseCommit/);
    const r = await submitPackage(exec.id, mk("a.txt"));
    expect(r.applied).toBe(1);
    await expect(submitPackage(exec.id, mk("a.txt"))).rejects.toThrow(/already/);
    expect(fs.readFileSync(path.join(project, "a.txt"), "utf8")).not.toBe("pkg\n"); // main tree untouched
    const cap = await captureExecution(exec.id);
    expect(cap.files).toEqual(["a.txt"]);
  });
});
