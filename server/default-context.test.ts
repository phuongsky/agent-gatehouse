import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-defctx-"));
const project = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-defctx-proj-"));
process.env.HACC_DATA_DIR = dataDir;
process.env.HACC_ALLOWED_PROJECT_ROOTS = project;
fs.mkdirSync(path.join(project, "src"));
fs.writeFileSync(path.join(project, "src", "App.tsx"), "export const OverviewMenu = 1;\n");
const { initDb, run } = await import("./db.js");
const { createTask, runAgent, previewContext } = await import("./orchestrator.js");

beforeAll(async () => {
  await initDb();
  run("INSERT INTO projects(id,name,root_path,created_at,updated_at) VALUES(?,?,?,?,?)", ["p1", "demo", project, new Date().toISOString(), new Date().toISOString()]);
});

describe("project context is the default for tasks with a project", () => {
  it("sends the project snapshot without any opt-in", async () => {
    const id = createTask("Overview", "Analyse the Overview menu", "p1");
    const r = await runAgent(id, "analyst", "mock");
    expect(r.context?.included).toContain("src/App.tsx");
    expect(r.text).toContain("OverviewMenu");
  });
  it("can be switched off explicitly", async () => {
    const id = createTask("Overview", "Analyse the Overview menu", "p1");
    const r = await runAgent(id, "analyst", "mock", { includeContext: false });
    expect(r.context).toBeUndefined();
    expect(r.text).not.toContain("OverviewMenu");
  });
  it("tells a project-less agent to stay brief instead of inventing a framework", async () => {
    const id = createTask("Overview", "Analyse the Overview menu");
    const r = await runAgent(id, "analyst", "mock");
    expect(r.context).toBeUndefined();
    expect(r.text).toMatch(/at most 8 lines/);
  });
  it("previews what would be sent without running a model", () => {
    const id = createTask("Overview", "Analyse the Overview menu", "p1");
    const p = previewContext(id);
    expect(p.included).toContain("src/App.tsx");
    expect(p.bytes).toBeGreaterThan(0);
    expect(() => previewContext(createTask("x", "no project here"))).toThrow(/no project/i);
  });
});
