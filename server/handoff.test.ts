import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";
import { git } from "./executor/git.js";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-ho-"));
const project = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-hoproj-"));
process.env.HACC_DATA_DIR = dataDir;
process.env.HACC_ALLOWED_PROJECT_ROOTS = project;
process.env.HACC_EXECUTOR = "worktree";
const { initDb, query, run } = await import("./db.js");
const { createTask } = await import("./orchestrator.js");
const { createHandoff, composeRequest } = await import("./handoff.js");
const { assess, act } = await import("./autopilot.js");
const { createExecution } = await import("./executor/executions.js");
const { buildWorkOrder } = await import("./dispatch/dispatch.js");

let parent = "", runId = "";
beforeAll(async () => {
  await git(project, ["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(project, "a.txt"), "one\n"); fs.writeFileSync(path.join(project, "b.txt"), "two\n");
  await git(project, ["add", "-A"]);
  await git(project, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]);
  await initDb();
  run("INSERT INTO projects(id,name,root_path,created_at,updated_at) VALUES(?,?,?,?,?)", ["p1", "demo", project, new Date().toISOString(), new Date().toISOString()]);
  parent = createTask("Analyse login", "analyse the login flow", "p1");
  runId = "run-1";
  run("INSERT INTO agent_runs(id,task_id,agent_id,provider_id,status,input,output,started_at) VALUES(?,?,?,?,?,?,?,?)", [runId, parent, "architect", "mock", "completed", "x", "## Finding 1\nvalidate email\n## Finding 2\nrate limit", new Date().toISOString()]);
});

describe("handoff", () => {
  it("wraps the excerpt as data and keeps the user's instruction first", () => {
    const r = composeRequest("Fix only the email check", "validate email", { agent: "architect", taskTitle: 'T "x"' });
    expect(r.startsWith("Fix only the email check")).toBe(true);
    expect(r).toContain('<earlier-analysis agent="architect" task="T \'x\'">'); expect(r).toContain("instruction above is authoritative");
    expect(composeRequest("", "just this", undefined)).toContain("Do what it describes");
  });

  it("creates one linked follow-up task per piece, with agent/files/skip-plan preset and secrets redacted", () => {
    const r = createHandoff(parent, runId, [
      { instruction: "Implement finding 1", excerpt: "validate email key sk-ant-abcdefghijklmnopqrstuvwx", target: "codex", files: ["a.txt"], skipPlan: true },
      { instruction: "Implement finding 2", excerpt: "rate limit", files: ["a.txt", "b.txt"] },
    ]);
    expect(r.children.length).toBe(2);
    expect(r.warnings.join(" ")).toMatch(/a\.txt is in pieces 1 and 2/);
    const c1 = r.children[0]!.taskId;
    const t = query<any>("SELECT * FROM tasks WHERE id=?", [c1])[0];
    expect(t.parent_task_id).toBe(parent); expect(t.project_id).toBe("p1"); expect(t.request).not.toContain("sk-ant-abc"); expect(t.request).toContain("[REDACTED API KEY]");
    const a = assess(c1);
    expect(a.stage).toBe("approve-plan"); expect(a.plan!.files).toEqual(["a.txt"]); expect(a.presetTarget).toBe("codex"); expect(a.parent!.id).toBe(parent);
    expect(a.plan!.text).toContain("Implement finding 1");
    // the second piece did not skip the plan, so it will be planned by a model first
    expect(["plan-start", "no-provider"]).toContain(assess(r.children[1]!.taskId).stage);
  });

  it("a skip-plan piece without files asks for them", () => {
    const r = createHandoff(parent, runId, [{ excerpt: "rate limit", skipPlan: true }]);
    expect(assess(r.children[0]!.taskId).stage).toBe("need-files");
  });

  it("validates everything first and creates nothing on a bad piece", () => {
    const count = () => query<any>("SELECT COUNT(*) n FROM tasks")[0].n;
    const n = count();
    expect(() => createHandoff(parent, runId, [{ instruction: "ok" }, {}])).toThrow(/Piece 2 is empty/);
    expect(() => createHandoff(parent, runId, [{ instruction: "ok", files: ["../x"] }])).toThrow(/not allowed/);
    expect(() => createHandoff(parent, runId, [{ instruction: "ok", target: "rm -rf" }])).toThrow(/Unknown dispatch target/);
    expect(() => createHandoff(parent, "other-run", [{ instruction: "ok" }])).toThrow(/does not belong/);
    expect(() => createHandoff(parent, runId, [])).toThrow(/1 to 8/);
    expect(count()).toBe(n);
  });

  it("extra instructions typed at the approval gate reach the agent's work order (and never override the file scope)", async () => {
    const r = createHandoff(parent, runId, [{ instruction: "do it", files: ["a.txt"], skipPlan: true }]);
    const id = r.children[0]!.taskId;
    await act(id, { action: "approve-plan", files: ["a.txt"], extra: "Do NOT touch the tests. Use key sk-ant-abcdefghijklmnopqrstuvwx" });
    const ap = query<any>("SELECT * FROM autopilot WHERE task_id=?", [id])[0];
    expect(ap.target).toBeNull(); expect(ap.extra_instructions).toContain("Do NOT touch the tests"); expect(ap.extra_instructions).not.toContain("sk-ant-abc");
    const x = await createExecution(ap.plan_approval_id);
    const order = buildWorkOrder(x.id);
    expect(order).toContain("Extra instructions from the user"); expect(order).toContain("Do NOT touch the tests");
    expect(order).toMatch(/Files you may change[\s\S]*- a\.txt/);
    expect(order).toContain("Change only the files listed above");
  });

  it("an agent chosen in the handoff survives plan approval unless the user picks another", async () => {
    const r = createHandoff(parent, runId, [{ instruction: "x", files: ["b.txt"], skipPlan: true, target: "codex" }]);
    const id = r.children[0]!.taskId;
    await act(id, { action: "approve-plan", files: ["b.txt"], target: "auto" });
    expect(query<any>("SELECT target FROM autopilot WHERE task_id=?", [id])[0].target).toBe("codex");
  });
});
