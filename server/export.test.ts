import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-ex-"));
process.env.HACC_DATA_DIR = dataDir;
const { initDb, run } = await import("./db.js");
const { createTask } = await import("./orchestrator.js");
const { safeFileName, assertSaveFolder, saveMarkdown, taskMarkdown, runMarkdown, fence } = await import("./export.js");

let taskId = "";
beforeAll(async () => {
  await initDb();
  const now = new Date().toISOString();
  taskId = createTask("Fix login", "make login safer", undefined);
  run("INSERT INTO agent_runs(id,task_id,agent_id,provider_id,status,input,output,started_at) VALUES(?,?,?,?,?,?,?,?)", ["r1", taskId, "architect", "mock", "completed", "x", "## Plan\nuse key sk-ant-abcdefghijklmnop1234 here\n```ts\nconst a=1\n```", now]);
  run("INSERT INTO agent_runs(id,task_id,agent_id,provider_id,status,input,error,started_at) VALUES(?,?,?,?,?,?,?,?)", ["r2", taskId, "coder", "mock", "failed", "x", "boom", now]);
});

describe("safeFileName", () => {
  it("keeps letters/digits and forces .md", () => {
    expect(safeFileName("Báo cáo: login/flow?*")).toBe("Báo cáo login flow.md");
    expect(safeFileName("a.md")).toBe("a.md");
    expect(safeFileName("../../etc/passwd")).toBe("etc passwd.md");
    expect(safeFileName("")).toBe("export.md");
    expect(safeFileName("CON")).toBe("export.md");
    expect(safeFileName("x".repeat(300)).length).toBeLessThanOrEqual(80);
  });
});

describe("assertSaveFolder", () => {
  const ok = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-exdest-"));
  it("accepts a normal folder", () => expect(assertSaveFolder(ok)).toBe(fs.realpathSync(ok)));
  it("rejects relative, missing, file, root, home, .git and system paths", () => {
    expect(() => assertSaveFolder("relative/dir")).toThrow(/full folder path/);
    expect(() => assertSaveFolder(path.join(ok, "nope"))).toThrow(/does not exist/);
    const f = path.join(ok, "f.txt"); fs.writeFileSync(f, "x");
    expect(() => assertSaveFolder(f)).toThrow(/not a folder/);
    expect(() => assertSaveFolder(path.parse(ok).root)).toThrow(/whole drive/);
    expect(() => assertSaveFolder(os.homedir())).toThrow(/home folder/);
    const git = path.join(ok, ".git"); fs.mkdirSync(git);
    expect(() => assertSaveFolder(git)).toThrow(/\.git/);
    if (process.platform !== "win32") expect(() => assertSaveFolder("/etc")).toThrow(/system|\.git|home/);
  });
});

describe("saveMarkdown", () => {
  it("writes to the exports folder, never overwrites, and redacts secrets", () => {
    const a = saveMarkdown([{ name: "note", markdown: "key sk-ant-abcdefghijklmnop1234" }], { kind: "exports" })[0]!;
    const b = saveMarkdown([{ name: "note.md", markdown: "second" }], { kind: "exports" })[0]!;
    expect(a.path).toContain(path.join(dataDir, "exports")); expect(path.basename(a.path)).toBe("note.md");
    expect(path.basename(b.path)).toBe("note (2).md");
    expect(fs.readFileSync(a.path, "utf8")).toContain("[REDACTED API KEY]");
    expect(fs.readFileSync(a.path, "utf8")).not.toContain("abcdefghijklmnop1234");
  });
  it("writes to a chosen folder and keeps names inside it", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-exdest-"));
    const [s] = saveMarkdown([{ name: "../../evil", markdown: "hi" }], { kind: "folder", dir });
    expect(path.dirname(s!.path)).toBe(fs.realpathSync(dir)); expect(fs.readdirSync(dir)).toEqual(["evil.md"]);
  });
  it("rejects empty, oversized and too many files", () => {
    expect(() => saveMarkdown([{ name: "a", markdown: "  " }], { kind: "exports" })).toThrow(/empty/);
    expect(() => saveMarkdown([{ name: "a", markdown: "x".repeat(2 * 1024 * 1024 + 1) }], { kind: "exports" })).toThrow(/larger/);
    expect(() => saveMarkdown(Array.from({ length: 21 }, (_, i) => ({ name: `f${i}`, markdown: "x" })), { kind: "exports" })).toThrow(/1 to 20/);
  });
});

describe("markdown builders", () => {
  it("fence is longer than any backtick run inside", () => {
    expect(fence("a ``` b").startsWith("````\n")).toBe(true);
  });
  it("exports one result with front matter, the request and redacted output", () => {
    const r = runMarkdown(taskId, "r1");
    expect(r.markdown.startsWith("---\n")).toBe(true);
    expect(r.markdown).toContain("make login safer"); expect(r.markdown).toContain("[REDACTED API KEY]"); expect(r.markdown).not.toContain("abcdefghijklmnop1234");
    expect(r.suggestedName.endsWith(".md")).toBe(true);
    expect(() => runMarkdown(taskId, "nope")).toThrow(/does not belong/);
  });
  it("exports a whole task, can filter runs, and includes errors", () => {
    const all = taskMarkdown(taskId).markdown;
    expect(all).toContain("### architect"); expect(all).toContain("### coder"); expect(all).toContain("boom");
    const some = taskMarkdown(taskId, { runIds: ["r2"] }).markdown;
    expect(some).not.toContain("### architect");
    expect(() => taskMarkdown("missing")).toThrow(/not found/);
  });
  it("includes execution diffs only when asked, fenced, and capped", () => {
    const now = new Date().toISOString();
    run("INSERT INTO executions(id,task_id,project_id,plan_approval_id,base_commit,scope_json,status,created_at,updated_at,expires_at,diff_hash,diff_text) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      ["e1", taskId, "p", "ap1", "abcdef1234567890", JSON.stringify({ files: ["a.ts"] }), "captured", now, now, now, "h".repeat(64), "+" + "z".repeat(70_000) + "\n```inner```"]);
    expect(taskMarkdown(taskId).markdown).not.toContain("zzzz");
    const withDiff = taskMarkdown(taskId, { includeDiff: true }).markdown;
    expect(withDiff).toContain("```diff"); expect(withDiff).toContain("diff cut at"); expect(withDiff).toContain("Allowed files: a.ts");
  });
});
