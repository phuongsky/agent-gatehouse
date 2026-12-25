import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";
import { git } from "./executor/git.js";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "agh-skf-"));
const project = fs.mkdtempSync(path.join(os.tmpdir(), "agh-skfproj-"));
process.env.HACC_DATA_DIR = dataDir;
process.env.HACC_ALLOWED_PROJECT_ROOTS = project;
process.env.HACC_EXECUTOR = "worktree";
process.env.AGH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agh-skfhome-"));
const { initDb, query, run } = await import("./db.js");
const { createTask, runAgent } = await import("./orchestrator.js");
const { providers } = await import("./providers/index.js");
const { attachSkills } = await import("./skills.js");
const { act } = await import("./autopilot.js");
const { createExecution } = await import("./executor/executions.js");
const { buildWorkOrder } = await import("./dispatch/dispatch.js");

let task = "";
beforeAll(async () => {
  await git(project, ["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(project, "a.txt"), "one\n");
  fs.mkdirSync(path.join(project, ".agh/skills/house-style"), { recursive: true });
  fs.writeFileSync(path.join(project, ".agh/skills/house-style/SKILL.md"), "---\nname: house-style\ndescription: style\n---\nAlways answer in haiku form.");
  await git(project, ["add", "-A"]);
  await git(project, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]);
  await initDb();
  run("INSERT INTO projects(id,name,root_path,created_at,updated_at) VALUES(?,?,?,?,?)", ["p1", "demo", project, new Date().toISOString(), new Date().toISOString()]);
  task = createTask("Edit a", "change a.txt please", "p1");
  attachSkills(task, ["project:agh:house-style"], ["project:agh:house-style"]);
});

describe("skills reach the agent", () => {
  it("adds the chosen skill to the provider's system text and records it in the audit log", async () => {
    let seen = "";
    const spy = { id: "spy", kind: "local", available: () => true, run: async (req: { system: string; prompt: string }) => { seen = req.system; return { text: "ok", provider: "spy", model: "spy" }; } };
    providers.push(spy as any);
    try { await runAgent(task, "analyst", "spy", { includeContext: false }); } finally { providers.pop(); }
    expect(seen).toContain('<skill name="house-style" scope="project">'); expect(seen).toContain("Always answer in haiku form.");
    expect(query<any>("SELECT details_json FROM audit_events WHERE event_type='agent.started' ORDER BY id DESC LIMIT 1")[0].details_json).toContain("project:agh:house-style");
  });
  it("adds it to the work order for CLI and IDE agents, and stops if the skill changed", async () => {
    await act(task, { action: "approve-plan", files: ["a.txt"], skipPlan: true } as any).catch(() => undefined);
    const ap = query<any>("SELECT plan_approval_id FROM autopilot WHERE task_id=?", [task])[0];
    expect(ap?.plan_approval_id).toBeTruthy();
    const x = await createExecution(ap.plan_approval_id);
    const order = buildWorkOrder(x.id);
    expect(order).toContain("## Skills chosen by the user"); expect(order).toContain("Always answer in haiku form.");
    expect(order.indexOf("Skills chosen")).toBeLessThan(order.indexOf("## Rules"));
    fs.appendFileSync(path.join(project, ".agh/skills/house-style/SKILL.md"), "\nchanged");
    expect(() => buildWorkOrder(x.id)).toThrow(/changed after you selected/);
  });
});
