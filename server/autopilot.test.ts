import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";
import { git } from "./executor/git.js";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-ap-"));
const project = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-approj-"));
const bin = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-apbin-"));
// Stand-in `claude` CLI (POSIX shell): reads the prompt, edits a.txt.
fs.writeFileSync(path.join(bin, "claude"), `#!/bin/sh\ncat >/dev/null\necho changed-by-agent >> a.txt\necho done\n`, { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
process.env.HACC_DATA_DIR = dataDir;
process.env.HACC_ALLOWED_PROJECT_ROOTS = project;
process.env.HACC_EXECUTOR = "apply";
process.env.HACC_ALLOW_CLI = "true";
const { initDb, query, run } = await import("./db.js");
const { createTask } = await import("./orchestrator.js");
const { assess, act, parsePlan, cleanFiles, forgetCommandCache } = await import("./autopilot.js");
const { config } = await import("./config.js");
const withoutCli = async <T>(fn: () => Promise<T> | T) => { config.allowCli = false; try { return await fn(); } finally { config.allowCli = true; } };
const { providers } = await import("./providers/index.js");

const PLAN = 'Change a.txt to add a line.\n\n```json\n{"files": ["a.txt", "../evil", ".env", "./src\\\\x.ts"]}\n```';
let planOut = PLAN; let reviewOut = "VERDICT: APPROVE\nlooks fine";
const planner = { id: "fake-api", kind: "api" as const, available: () => true, run: async (i: any) => ({ text: /Finish your answer with exactly ONE fenced json block/.test(i.system) ? planOut : reviewOut, provider: "fake-api", model: "t" }) };

const until = async (fn: () => boolean) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 50)); } throw new Error("timeout: " + JSON.stringify(assess(lastTask))); };
let lastTask = "";

beforeAll(async () => {
  await git(project, ["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(project, "a.txt"), "one\n");
  await git(project, ["add", "-A"]);
  await git(project, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]);
  await initDb();
  run("INSERT INTO projects(id,name,root_path,created_at,updated_at) VALUES(?,?,?,?,?)", ["p1", "demo", project, new Date().toISOString(), new Date().toISOString()]);
});

describe("plan parsing", () => {
  it("extracts the file list, strips the block, rejects unsafe paths", () => {
    const p = parsePlan(PLAN);
    expect(p.files).toEqual(["a.txt", "src/x.ts"]); expect(p.rejected).toEqual(["../evil", ".env"]); expect(p.text).not.toContain("```");
    expect(parsePlan("no block").files).toBeNull();
    expect(parsePlan('```json\n{"files": []}\n```').files).toEqual([]);
    expect(parsePlan("```json\nnot json\n```").files).toBeNull();
    expect(cleanFiles(["node_modules/x/y.js", "/abs", "ok/f.ts", "id_rsa", "a.pem"]).files).toEqual(["ok/f.ts"]);
  });
});

describe.skipIf(process.platform === "win32")("autopilot", () => {
  it("without any model it says how to connect one, and lets you list files by hand", async () => {
    const t = createTask("no model", "do something useful", "p1"); lastTask = t;
    const a = await withoutCli(() => assess(t));
    expect(a.stage).toBe("no-provider"); expect(a.blockers[0]!.how.join(" ")).toMatch(/ANTHROPIC_API_KEY/); expect(a.blockers[0]!.copy).toBeTruthy();
    const b = await act(t, { action: "approve-plan", files: ["a.txt"] });
    expect(b.stage).toBe("start-agent"); expect(b.auto).toBe(true);
  });

  it("task without project asks for one", async () => {
    const t = createTask("x", "no project here", undefined); lastTask = t;
    expect(assess(t).stage).toBe("need-project"); expect(assess(t).projects!.length).toBeGreaterThan(0);
    await expect(act(t, { action: "set-project", projectId: "nope" })).rejects.toThrow(/not found/);
    expect((await act(t, { action: "set-project", projectId: "p1" })).stage).not.toBe("need-project");
  });

  it("full run: plan -> your approval -> agent -> review -> your approval -> merge", async () => {
    providers.push(planner as any);
    try {
      planOut = 'Add a line to a.txt.\n```json\n{"files": ["a.txt"]}\n```';
      const t = createTask("add line", "add a line to a.txt", "p1"); lastTask = t;
      expect(assess(t).stage).toBe("plan-start"); expect(assess(t).auto).toBe(true);
      await act(t, { action: "advance" });
      await until(() => assess(t).stage === "approve-plan");
      expect(assess(t).plan!.files).toEqual(["a.txt"]);
      // nothing happens without the human gate:
      await act(t, { action: "advance" }); expect(assess(t).stage).toBe("approve-plan");
      await expect(act(t, { action: "approve-diff" })).rejects.toThrow(/Not possible now/);
      await expect(act(t, { action: "approve-plan", files: ["../x"] })).rejects.toThrow(/not allowed/);
      expect((await act(t, { action: "approve-plan", files: ["a.txt"] })).stage).toBe("start-agent");
      await act(t, { action: "advance" });
      await until(() => ["approve-diff", "review-start"].includes(assess(t).stage) || assess(t).stage === "error");
      if (assess(t).stage === "review-start") await act(t, { action: "advance" });
      await until(() => assess(t).stage === "approve-diff");
      const d = assess(t);
      expect(d.diff!.text).toContain("+changed-by-agent"); expect(d.diff!.review!.verdict).toBe("approve"); expect(d.execution!.target).toBe("claude-code");
      expect(fs.readFileSync(path.join(project, "a.txt"), "utf8")).toBe("one\n"); // still untouched
      await expect(act(t, { action: "apply", confirmDiffHash: d.diff!.hash })).rejects.toThrow(/Not possible now/);
      expect((await act(t, { action: "approve-diff" })).stage).toBe("apply");
      await expect(act(t, { action: "apply", confirmDiffHash: "wrong" })).rejects.toThrow(/confirmDiffHash/);
      expect((await act(t, { action: "apply", confirmDiffHash: d.diff!.hash })).stage).toBe("done");
      expect(fs.readFileSync(path.join(project, "a.txt"), "utf8")).toContain("changed-by-agent");
    } finally { providers.splice(providers.indexOf(planner as any), 1); }
  });

  it("analysis-only plans finish without an executor; a plan without a file list asks for one", async () => {
    providers.push(planner as any);
    try {
      planOut = 'Just an answer.\n```json\n{"files": []}\n```';
      const t = createTask("question", "explain how a.txt is used", "p1"); lastTask = t;
      await act(t, { action: "advance" }); await until(() => assess(t).stage === "approve-plan");
      expect((await act(t, { action: "approve-plan", files: [] })).stage).toBe("analysis-done");
      planOut = "Plan without a machine-readable list.";
      const u = createTask("q2", "change something", "p1"); lastTask = u;
      await act(u, { action: "advance" }); await until(() => assess(u).stage === "need-files");
    } finally { providers.splice(providers.indexOf(planner as any), 1); }
  });

  it("a failing step shows the error and can be retried; rejecting the diff offers a restart", async () => {
    providers.push(planner as any);
    try {
      planOut = 'x\n```json\n{"files": ["a.txt"]}\n```';
      const t = createTask("redo", "edit a.txt", "p1"); lastTask = t;
      await act(t, { action: "advance" }); await until(() => assess(t).stage === "approve-plan");
      await act(t, { action: "approve-plan", files: ["a.txt"], target: "nonexistent-agent" });
      const r = await act(t, { action: "advance" });
      expect(r.stage).toBe("error"); expect(r.error).toMatch(/Unknown dispatch target/);
      expect((await act(t, { action: "retry" })).stage).toBe("start-agent");
      await act(t, { action: "restart" }); expect(assess(t).stage).toBe("approve-plan");
    } finally { providers.splice(providers.indexOf(planner as any), 1); }
  });

  it("two simultaneous 'advance' calls start only one agent", async () => {
    providers.push(planner as any);
    try {
      planOut = 'x\n```json\n{"files": ["a.txt"]}\n```';
      const t = createTask("dbl", "edit a.txt twice?", "p1"); lastTask = t;
      await act(t, { action: "advance" }); await until(() => assess(t).stage === "approve-plan");
      await act(t, { action: "approve-plan", files: ["a.txt"] });
      await Promise.all([act(t, { action: "advance" }), act(t, { action: "advance" })]);
      expect(assess(t).stage).not.toBe("error");
      expect(query("SELECT id FROM executions WHERE plan_approval_id=(SELECT plan_approval_id FROM autopilot WHERE task_id=?)", [t]).length).toBe(1);
    } finally { providers.splice(providers.indexOf(planner as any), 1); }
  });
});
