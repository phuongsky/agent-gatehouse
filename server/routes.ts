import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { config } from "./config.js";
import { query, run } from "./db.js";
import { providers } from "./providers/index.js";
import { agents } from "./agents/definitions.js";
import { previewContext, createTask, runAgent, createApproval, decideApproval } from "./orchestrator.js";
import { assertProjectAllowed, assertSafeRelativePath } from "./security.js";
import { pickFolder } from "./folder-picker.js";
import { addPickedProject } from "./project-registry.js";
import { assess, act } from "./autopilot.js";
import { createHandoff } from "./handoff.js";
import { listSkills, previewSkill, attachSkills, attachedSkills } from "./skills.js";
import { taskMarkdown, runMarkdown, saveMarkdown, exportsDir, assertSaveFolder } from "./export.js";
import { chatHubEnabled, chatRoots, listSessions, getSession, buildBundle } from "./chat-hub/index.js";
/** Express 4 does not catch rejected promises: forward them to the JSON error handler instead of crashing the server. */
const ah = (fn: (req: any, res: any, next: any) => Promise<unknown>) => (req: any, res: any, next: any) => { fn(req, res, next).catch(next); };

export const router = Router();
const stamp = () => new Date().toISOString();

router.get("/health", (_req, res) => {
  const body: Record<string, unknown> = { ok: true, name: "HACC", mode: "controlled" };
  if (config.executorLevel !== "off") body.executor = config.executorLevel;
  if (config.maestroStateDir) body.maestro = true;
  res.json(body);
});
router.get("/agents", (_req, res) => res.json(agents));
router.get("/providers", (_req, res) => res.json(providers.map(p => ({ id: p.id, kind: p.kind, available: p.available() }))));

router.get("/projects", (_req, res) => res.json(query("SELECT * FROM projects ORDER BY created_at DESC")));
router.post("/projects", (req, res) => {
  const body = z.object({ name: z.string().min(1), rootPath: z.string().min(1), defaultBranch: z.string().optional() }).parse(req.body);
  assertProjectAllowed(body.rootPath);
  if (!fs.existsSync(body.rootPath) || !fs.statSync(body.rootPath).isDirectory()) return res.status(400).json({ error: "Project directory does not exist." });
  const id = crypto.randomUUID();
  run("INSERT INTO projects(id,name,root_path,default_branch,created_at,updated_at) VALUES(?,?,?,?,?,?)",
    [id, body.name, path.resolve(body.rootPath), body.defaultBranch ?? null, stamp(), stamp()]);
  res.status(201).json({ id });
});

// The native folder dialog opens on the machine running HACC, so only offer it when the server is local.
router.post("/projects/pick", ah(async (_req, res) => {
  if (!["127.0.0.1", "localhost", "::1"].includes(config.host)) return res.status(403).json({ error: "Folder dialog is only available when HACC listens on localhost." });
  try {
    const picked = await pickFolder();
    if (!picked) return res.json({ cancelled: true });
    const added = addPickedProject(picked);
    res.status(added.alreadyRegistered ? 200 : 201).json(added);
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
}));

// Register a project from a path the user typed, pasted or dragged into the dashboard.
// Same guards as the native dialog: must exist, not a drive root, not the home folder;
// persists to .env via addPickedProject.
router.post("/projects/register", (req, res) => {
  const body = z.object({ path: z.string().min(1).max(500) }).parse(req.body);
  try {
    const added = addPickedProject(body.path);
    res.status(added.alreadyRegistered ? 200 : 201).json(added);
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.get("/tasks", (_req, res) => res.json(query("SELECT * FROM tasks ORDER BY created_at DESC")));
router.post("/tasks", (req, res) => {
  const body = z.object({ title: z.string().min(1), request: z.string().min(5), projectId: z.string().optional() }).parse(req.body);
  if (body.projectId && !query("SELECT id FROM projects WHERE id=?", [body.projectId]).length) return res.status(404).json({ error: "Project not found." });
  res.status(201).json({ id: createTask(body.title, body.request, body.projectId) });
});
router.get("/tasks/:id/runs", (req, res) => res.json(query("SELECT id,agent_id,provider_id,status,output,error,started_at,finished_at FROM agent_runs WHERE task_id=? ORDER BY started_at", [req.params.id])));
router.post("/tasks/:id/context-preview", (req, res) => {
  const body = z.object({ files: z.array(z.string()).max(20).optional(), autoPick: z.boolean().optional() }).parse(req.body ?? {});
  try { res.json(previewContext(req.params.id, body.files ?? [], body.autoPick ?? true)); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.post("/tasks/:id/run-agent", ah(async (req, res) => {
  const body = z.object({ agentId: z.string(), providerId: z.string(), includeContext: z.boolean().optional(), files: z.array(z.string()).max(20).optional(), autoPick: z.boolean().optional(), agentic: z.boolean().optional() }).parse(req.body);
  try { res.json(await runAgent(req.params.id, body.agentId, body.providerId, { includeContext: body.includeContext, files: body.files, autoPick: body.autoPick, agentic: body.agentic })); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
}));
router.post("/tasks/:id/approval", (req, res) => {
  const body = z.object({ plan: z.string().min(1), files: z.array(z.string()).default([]) }).parse(req.body);
  const files = body.files.map(assertSafeRelativePath);
  res.status(201).json(createApproval(req.params.id, body.plan, files));
});
router.post("/approvals/:id/decision", (req, res) => {
  const body = z.object({ approve: z.boolean(), diffSha256: z.string().optional() }).parse(req.body);
  try { res.json(decideApproval(req.params.id, body.approve, body.diffSha256)); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
// "Run" mode: one endpoint that says what is needed next, and one that moves the task along.
router.post("/tasks/:id/handoff", (req, res) => {
  const body = z.object({ runId: z.string().optional(), items: z.array(z.object({ title: z.string().max(120).optional(), instruction: z.string().max(6000).optional(), excerpt: z.string().max(30000).optional(), target: z.string().optional(), files: z.array(z.string()).max(40).optional(), skipPlan: z.boolean().optional() })).min(1).max(8) }).parse(req.body);
  try { res.json(createHandoff(req.params.id, body.runId, body.items)); } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
// ---- Skills (SKILL.md folders). Listing and preview are read-only; attaching stores the choice and a content hash on the task. ----
router.get("/skills", (req, res) => {
  try { res.json(listSkills({ taskId: typeof req.query.taskId === "string" ? req.query.taskId : undefined, projectId: typeof req.query.projectId === "string" ? req.query.projectId : undefined })); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.get("/skills/preview", (req, res) => {
  try { res.json(previewSkill(String(req.query.id ?? ""), { taskId: typeof req.query.taskId === "string" ? req.query.taskId : undefined, projectId: typeof req.query.projectId === "string" ? req.query.projectId : undefined })); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.get("/tasks/:id/skills", (req, res) => res.json({ skills: attachedSkills(req.params.id) }));
router.post("/tasks/:id/skills", (req, res) => {
  const body = z.object({ ids: z.array(z.string().max(120)).max(8), reviewed: z.array(z.string().max(120)).max(8).optional() }).parse(req.body);
  try { res.json({ skills: attachSkills(req.params.id, body.ids, body.reviewed ?? []) }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// ---- Export to Markdown. Building is read-only; saving only creates new .md files in a folder the user chose. ----
const isLocal = () => ["127.0.0.1", "localhost", "::1"].includes(config.host);
router.get("/tasks/:id/export", (req, res) => {
  try {
    const runs = typeof req.query.runs === "string" && req.query.runs ? req.query.runs.split(",").slice(0, 50) : undefined;
    res.json(taskMarkdown(req.params.id, { runIds: runs, includeDiff: req.query.diff === "1" }));
  } catch (e) { res.status(404).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.get("/tasks/:id/runs/:runId/export", (req, res) => {
  try { res.json(runMarkdown(req.params.id, req.params.runId)); }
  catch (e) { res.status(404).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.get("/export/info", (_req, res) => res.json({ exportsDir: exportsDir(), canPickFolder: isLocal() }));
router.post("/export/save", (req, res) => {
  const body = z.object({
    files: z.array(z.object({ name: z.string().min(1).max(200), markdown: z.string().min(1).max(3_000_000) })).min(1).max(20),
    dest: z.discriminatedUnion("kind", [z.object({ kind: z.literal("exports") }), z.object({ kind: z.literal("folder"), dir: z.string().min(1).max(500) })])
  }).parse(req.body);
  if (body.dest.kind === "folder" && !isLocal()) return res.status(403).json({ error: "Saving to a folder is only available when HACC listens on localhost." });
  try {
    const saved = saveMarkdown(body.files, body.dest);
    run("INSERT INTO audit_events(event_type,actor,details_json,created_at) VALUES(?,?,?,?)", ["export.saved", "user", JSON.stringify({ files: saved.map(s => s.path) }), stamp()]);
    res.status(201).json({ saved });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.post("/export/pick-folder", ah(async (_req, res) => {
  if (!isLocal()) return res.status(403).json({ error: "Folder dialog is only available when HACC listens on localhost." });
  try {
    const picked = await pickFolder();
    if (!picked) return res.json({ cancelled: true });
    res.json({ path: assertSaveFolder(picked) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
}));

router.get("/tasks/:id/autopilot", (req, res) => { try { res.json(assess(req.params.id)); } catch (e) { res.status(404).json({ error: e instanceof Error ? e.message : String(e) }); } });
router.post("/tasks/:id/autopilot", ah(async (req, res) => {
  const body = z.discriminatedUnion("action", [
    z.object({ action: z.literal("advance"), target: z.string().optional() }), z.object({ action: z.literal("retry") }), z.object({ action: z.literal("replan") }),
    z.object({ action: z.literal("set-project"), projectId: z.string() }),
    z.object({ action: z.literal("approve-plan"), files: z.array(z.string()).max(40), target: z.string().optional(), extra: z.string().max(4000).optional() }),
    z.object({ action: z.literal("manual-done") }), z.object({ action: z.literal("approve-diff") }), z.object({ action: z.literal("reject-diff") }),
    z.object({ action: z.literal("apply"), confirmDiffHash: z.string() }), z.object({ action: z.literal("restart") })]).parse(req.body);
  try { res.json(await act(req.params.id, body)); } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
}));
router.get("/approvals", (_req, res) => res.json(query("SELECT * FROM approvals ORDER BY created_at DESC")));
router.get("/audit", (_req, res) => res.json(query("SELECT * FROM audit_events ORDER BY id DESC LIMIT 100")));

/**
 * Deliberately no endpoint to write arbitrary files or execute arbitrary shell commands.
 * Approved plans are records only. A future executor must revalidate hash, paths,
 * project root, command allowlist and approval freshness before each operation.
 */

// Chat hub: read-only view of other agents' local transcripts. Off until HACC_CHAT_HUB=on.
const needHub = (_req: any, res: any, next: any) => chatHubEnabled() ? next() : res.status(403).json({ error: "Chat hub is off. Set HACC_CHAT_HUB=on in .env and restart HACC.", enabled: false });
router.get("/chats/status", (_req, res) => res.json({ enabled: chatHubEnabled(), roots: chatHubEnabled() ? chatRoots() : [] }));
router.get("/chats/sessions", needHub, (req, res) => {
  const q = z.object({ q: z.string().max(200).optional(), source: z.string().max(30).optional(), cwd: z.string().max(500).optional() }).parse(req.query);
  res.json(listSessions(q));
});
router.get("/chats/sessions/:id", needHub, (req, res) => {
  try { res.json(getSession(req.params.id, { tools: req.query.tools === "1" })); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.post("/chats/bundle", needHub, (req, res) => {
  const b = z.object({ sessions: z.array(z.string()).min(1).max(10), assistantOnly: z.boolean().optional(), lastN: z.number().int().min(1).max(500).optional(), maxChars: z.number().int().optional() }).parse(req.body);
  try { res.json(buildBundle(b.sessions, b)); } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
