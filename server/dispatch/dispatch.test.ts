import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";
import { git } from "../executor/git.js";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-disp-"));
const project = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-dproj-"));
const bin = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-bin-"));
// A stand-in "claude" CLI: edits a.txt (allowed) and b.txt (outside scope), echoes stdin's first line.
// Windows spawns .cmd shims via shell:true (PATHEXT), POSIX runs the #!/bin/sh script.
fs.writeFileSync(path.join(bin, "claude"), `#!/bin/sh\nread first\necho changed >> a.txt\necho sneaky > b.txt\necho "got: $first"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(bin, "claude.cmd"), `@echo off\r\nset /p first=\r\necho changed >> a.txt\r\necho sneaky > b.txt\r\necho got: %first%\r\n`);
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
process.env.HACC_DATA_DIR = dataDir;
process.env.HACC_ALLOWED_PROJECT_ROOTS = project;
process.env.HACC_EXECUTOR = "apply";
process.env.HACC_ALLOW_CLI = "true";
process.env.HACC_REQUIRE_REVIEW = "true";
// config.ts snapshots env at import time, so this must be set before the dynamic imports below.
process.env.ANTHROPIC_API_KEY = "";
const { initDb, query, run } = await import("../db.js");
const { createTask, createApproval, decideApproval } = await import("../orchestrator.js");
const { createExecution, captureExecution } = await import("../executor/executions.js");
const { startDispatch, buildWorkOrder, listDispatches } = await import("./dispatch.js");
const { reviewExecution, parseVerdict } = await import("./review.js");

async function prepared(files: string[]) {
  const taskId = createTask("Edit a", "change a.txt please");
  run("UPDATE tasks SET project_id='p1' WHERE id=?", [taskId]);
  const approval = createApproval(taskId, "edit", files);
  run("UPDATE approvals SET status='approved' WHERE id=?", [approval.id]);
  return createExecution(approval.id);
}
const waitDone = async (id: string) => { for (let i = 0; i < 100; i++) { const d = listDispatches(id)[0] as any; if (d && d.status !== "running") return d; await new Promise(r => setTimeout(r, 50)); } throw new Error("timeout"); };

beforeAll(async () => {
  await git(project, ["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(project, "a.txt"), "one\n");
  await git(project, ["add", "-A"]);
  await git(project, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]);
  await initDb();
  run("INSERT INTO projects(id,name,root_path,created_at,updated_at) VALUES(?,?,?,?,?)", ["p1", "demo", project, new Date().toISOString(), new Date().toISOString()]);
});

describe("dispatch + cross-review", () => {
  it("work order lists the scope and rules", async () => {
    const x = await prepared(["a.txt"]);
    const md = buildWorkOrder(x.id);
    expect(md).toContain("- a.txt"); expect(md).toContain("change a.txt please"); expect(md).toMatch(/Work only inside this folder/);
  });

  it("runs a CLI agent in the worktree; out-of-scope edits are rejected at capture", async () => {
    const x = await prepared(["a.txt"]);
    const r = startDispatch(x.id, "claude-code");
    expect(r.mode).toBe("cli");
    expect(() => startDispatch(x.id, "claude-code")).toThrow(/already running/);
    const d = await waitDone(x.id);
    expect(d.status).toBe("done"); expect(d.output).toContain("got: # Work order");
    expect(fs.readFileSync(path.join(project, "a.txt"), "utf8")).toBe("one\n"); // main tree untouched
    await expect(captureExecution(x.id)).rejects.toThrow(/scope|outside|not approved/i);
  });

  it("manual target returns worktree + order and runs nothing; unknown target rejected", async () => {
    const x = await prepared(["a.txt"]);
    const r = startDispatch(x.id, "roo-code") as any;
    expect(r.mode).toBe("manual"); expect(r.worktreePath).toContain(x.id); expect(r.workOrder).toContain("Work order");
    expect(() => startDispatch(x.id, "rm -rf")).toThrow(/Unknown dispatch target/);
  });

  it("cross-review is bound to the diff hash and gates approval when required", async () => {
    const x = await prepared(["a.txt", "b.txt"]);
    startDispatch(x.id, "claude-code"); await waitDone(x.id);
    const cap = await captureExecution(x.id);
    expect(() => decideApproval(cap.diffApprovalId, true, cap.diffHash)).toThrow(/cross-review/);
    const rev = await reviewExecution(x.id, "mock");
    expect(["approve", "changes", "block", "unclear"]).toContain(rev.verdict);
    expect(rev.warning).toBeUndefined(); // mock is not the same vendor as claude-code
    decideApproval(cap.diffApprovalId, true, cap.diffHash);
    expect(query("SELECT id FROM reviews WHERE diff_hash=?", [cap.diffHash]).length).toBe(1);
  });

  it("unavailable reviewer is refused; verdict parsing", async () => {
    const x = await prepared(["a.txt", "b.txt"]);
    startDispatch(x.id, "claude-code"); await waitDone(x.id);
    await captureExecution(x.id);
    // ANTHROPIC_API_KEY was cleared before config.ts imported, so anthropic is unavailable.
    await expect(reviewExecution(x.id, "anthropic")).rejects.toThrow(/not available/);
    expect(parseVerdict("VERDICT: CHANGES\n- x")).toBe("changes");
    expect(parseVerdict("looks fine")).toBe("unclear");
  });
});
