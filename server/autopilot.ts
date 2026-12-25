/**
 * "Run" mode: give HACC a task and it works out the next step by itself.
 * It only stops for (1) things you must configure, (2) questions it cannot answer, (3) the three human gates:
 * approve the plan, approve the diff, merge. It never approves or merges on its own.
 */
import { spawnSync } from "node:child_process";
import { query, run } from "./db.js";
import { config } from "./config.js";
import { providers, getProvider } from "./providers/index.js";
import { assertSafeRelativePath } from "./security.js";
import { runAgent, createApproval, decideApproval } from "./orchestrator.js";
import { createExecution, captureExecution, applyExecution, discardExecution } from "./executor/executions.js";
import { startDispatch, buildWorkOrder, listDispatches, isBusy } from "./dispatch/dispatch.js";
import { reviewExecution } from "./dispatch/review.js";
import { redact } from "./chat-hub/redact.js";

export const STEPS = ["Plan", "Approve plan", "Agent works", "Review", "Approve result", "Merge"];
export type Stage = "need-project" | "no-provider" | "plan-start" | "planning" | "plan-failed" | "need-files" | "approve-plan" | "analysis-done"
  | "executor-off" | "start-agent" | "running" | "manual-edit" | "agent-failed" | "capture-failed" | "review-start" | "approve-diff"
  | "diff-rejected" | "apply-disabled" | "apply" | "done" | "error";
export interface Blocker { code: string; title: string; how: string[]; copy?: string }
export interface Assessment {
  taskId: string; stage: Stage; step: number; steps: string[]; title: string; detail?: string;
  /** The server can take the next step itself: the UI should call advance. */
  auto: boolean; working: boolean; blockers: Blocker[]; error?: string;
  plan?: { text: string; files: string[]; rejected: string[] };
  execution?: { id: string; status: string; worktreePath: string | null; target?: string };
  manual?: { worktreePath: string; workOrder: string };
  diff?: { files: string[]; text: string; hash: string; review?: { provider: string; verdict: string; text: string } };
  dispatches?: Array<{ target: string; status: string; error?: string | null }>;
  projects?: Array<{ id: string; name: string }>;
  /** Agent chosen earlier (for example by a handoff), so the UI can preselect it. */
  presetTarget?: string;
  skipPlan?: boolean;
  /** Set when this task was created from another task's result. */
  parent?: { id: string; title: string };
}

const now = () => new Date().toISOString();
const audit = (type: string, details: unknown) => run("INSERT INTO audit_events(event_type,actor,details_json,created_at) VALUES(?,?,?,?)", [type, "local-user", JSON.stringify(details), now()]);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- small helpers ----------
const cmdCache = new Map<string, { at: number; ok: boolean }>();
export function commandExists(cmd: string): boolean {
  const hit = cmdCache.get(cmd); if (hit && Date.now() - hit.at < 30_000) return hit.ok;
  const ok = spawnSync(process.platform === "win32" ? "where" : "which", [cmd], { stdio: "ignore" }).status === 0;
  cmdCache.set(cmd, { at: Date.now(), ok }); return ok;
}
export const forgetCommandCache = () => cmdCache.clear();
const family = (id: string) => (/claude|anthropic/.test(id) ? "anthropic" : /codex|openai/.test(id) ? "openai" : id);
const apiProviders = () => providers.filter(p => p.kind !== "mock" && p.available() && (p.kind !== "cli" || commandExists(p.id.replace(/-cli$/, ""))));
/** Planner: prefer an API provider (it can read files with tools); fall back to an installed CLI. */
export function pickPlanner() { const a = apiProviders(); return a.find(p => p.kind === "api") ?? a[0]; }
export function pickReviewer(implementerTarget?: string) {
  const a = apiProviders(); const fam = implementerTarget ? family(implementerTarget) : undefined;
  return a.find(p => family(p.id) !== fam) ?? a[0];
}
export function pickTarget(requested?: string): { id: string; reason: string } {
  if (requested && requested !== "auto") return { id: requested, reason: "chosen by you" };
  if (config.allowCli) {
    if (commandExists("claude")) return { id: "claude-code", reason: "Claude Code CLI found on this computer" };
    if (commandExists("codex")) return { id: "codex", reason: "Codex CLI found on this computer" };
  }
  return { id: "other", reason: "no headless CLI available, so you will edit in your IDE agent" };
}

const BAD_PATH = /^(\.git\/|\.env|node_modules\/)|(^|\/)(\.env[^/]*|id_rsa[^/]*|[^/]*\.pem)$/i;
export function cleanFiles(list: string[]): { files: string[]; rejected: string[] } {
  const files: string[] = [], rejected: string[] = [];
  for (const raw of list) {
    const f = raw.trim().replace(/\\/g, "/").replace(/^\.\//, "");
    if (!f) continue;
    try { assertSafeRelativePath(f); if (BAD_PATH.test(f)) throw new Error("protected"); if (!files.includes(f)) files.push(f); }
    catch { rejected.push(raw.trim()); }
  }
  return { files: files.slice(0, 25), rejected };
}
export function parsePlan(output: string): { text: string; files: string[] | null; rejected: string[] } {
  const blocks = [...output.matchAll(/```json\s*([\s\S]*?)```/gi)];
  const last = blocks[blocks.length - 1];
  if (!last) return { text: output, files: null, rejected: [] };
  const text = (output.slice(0, last.index) + output.slice(last.index! + last[0].length)).trim();
  try {
    const j = JSON.parse(last[1]!) as { files?: unknown };
    if (!Array.isArray(j.files)) return { text, files: null, rejected: [] };
    const c = cleanFiles(j.files.filter((x): x is string => typeof x === "string"));
    return { text, files: c.files, rejected: c.rejected };
  } catch { return { text, files: null, rejected: [] }; }
}
const PLAN_RULES = `Finish your answer with exactly ONE fenced json block and nothing after it:
\`\`\`json
{"files": ["relative/path/one.ext", "relative/path/two.ext"]}
\`\`\`
List only the files that must be created or changed to do the task (at most 25, relative to the project root, forward slashes). Do not list files you only read. If the task needs no code change (pure analysis or an answer), return {"files": []}.`;

// ---------- state ----------
type Ap = { plan_approval_id: string | null; execution_id: string | null; target: string | null; reviewer: string | null; last_error: string | null; extra_instructions: string | null; preset_files: string | null; skip_plan: number };
const getAp = (taskId: string): Ap => query<Ap>("SELECT * FROM autopilot WHERE task_id=?", [taskId])[0]
  ?? { plan_approval_id: null, execution_id: null, target: null, reviewer: null, last_error: null, extra_instructions: null, preset_files: null, skip_plan: 0 };
function setAp(taskId: string, patch: Partial<Ap>) {
  const cur = getAp(taskId); const next = { ...cur, ...patch };
  run("INSERT INTO autopilot(task_id,plan_approval_id,execution_id,target,reviewer,last_error,extra_instructions,preset_files,skip_plan,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(task_id) DO UPDATE SET plan_approval_id=excluded.plan_approval_id,execution_id=excluded.execution_id,target=excluded.target,reviewer=excluded.reviewer,last_error=excluded.last_error,extra_instructions=excluded.extra_instructions,preset_files=excluded.preset_files,skip_plan=excluded.skip_plan,updated_at=excluded.updated_at",
    [taskId, next.plan_approval_id, next.execution_id, next.target, next.reviewer, next.last_error, next.extra_instructions, next.preset_files, next.skip_plan, now()]);
}
/** Used by handoff: a follow-up task starts with the agent, files and "use this as the plan" already chosen. */
export function seedAutopilot(taskId: string, seed: { target?: string; files?: string[]; skipPlan?: boolean }) {
  setAp(taskId, { target: seed.target && seed.target !== "auto" ? seed.target : null, preset_files: seed.files?.length ? JSON.stringify(seed.files) : null, skip_plan: seed.skipPlan ? 1 : 0 });
}
const planning = new Set<string>();

const parentOf = (taskId: string) => query<{ id: string; title: string }>("SELECT p.id,p.title FROM tasks t JOIN tasks p ON p.id=t.parent_task_id WHERE t.id=?", [taskId])[0];
type Task = { id: string; title: string; request: string; project_id: string | null };
type Exec = { id: string; status: string; worktree_path: string | null; diff_hash: string | null; diff_text: string | null; diff_approval_id: string | null; scope_json: string };

export function assess(taskId: string): Assessment {
  const task = query<Task>("SELECT * FROM tasks WHERE id=?", [taskId])[0];
  if (!task) throw new Error("Task not found.");
  const ap = getAp(taskId);
  const base = (stage: Stage, step: number, title: string, extra: Partial<Assessment> = {}): Assessment =>
    ({ taskId, stage, step, steps: STEPS, title, auto: false, working: false, blockers: [], presetTarget: ap.target ?? undefined, parent: parentOf(task.id), ...extra });

  if (ap.last_error) return base("error", 0, "Something went wrong", { error: ap.last_error });
  if (!task.project_id) return base("need-project", 0, "Which project is this for?", { detail: "The agent needs to see your code.", projects: query<{ id: string; name: string }>("SELECT id,name FROM projects ORDER BY created_at DESC") });

  // ---- planning ----
  if (!ap.plan_approval_id) {
    if (ap.skip_plan) {
      const preset = cleanFiles(ap.preset_files ? (JSON.parse(ap.preset_files) as string[]) : []);
      const plan = { text: task.request, files: preset.files, rejected: preset.rejected };
      return base(preset.files.length ? "approve-plan" : "need-files", 1, preset.files.length ? "Check what the agent will get" : "Which files should change?",
        { plan, skipPlan: true, detail: "This follow-up task skips the AI plan: the text below IS the plan." });
    }
    const runs = query<{ status: string; output: string | null; error: string | null }>("SELECT status,output,error FROM agent_runs WHERE task_id=? AND agent_id='architect' ORDER BY started_at DESC", [taskId]);
    const latest = runs[0];
    if (planning.has(taskId) || latest?.status === "running") return base("planning", 0, "Reading your project and writing a plan…", { working: true, detail: "You can close this window; it keeps going." });
    if (!latest) {
      if (!pickPlanner()) return base("no-provider", 0, "No AI model is connected yet", {
        blockers: [{ code: "no-provider", title: "Connect a model so HACC can write the plan", how: [
          "Easiest: add ANTHROPIC_API_KEY=… to the .env file (or OPENAI_BASE_URL, OPENAI_API_KEY and OPENAI_MODEL for an OpenAI-compatible service).",
          "Or use a CLI you already have: install Claude Code or Codex, then add HACC_ALLOW_CLI=true to .env.",
          "Then restart HACC (stop `npm run dev`, start it again).",
          "No model? You can skip the AI plan: list the files yourself below."], copy: "ANTHROPIC_API_KEY=" }] });
      return base("plan-start", 0, "Preparing to write a plan", { auto: true });
    }
    if (latest.status === "failed") return base("plan-failed", 0, "The planning run failed", { error: latest.error ?? "Unknown error" });
    const parsed = parsePlan(latest.output ?? "");
    const plan = { text: parsed.text, files: parsed.files ?? [], rejected: parsed.rejected };
    if (parsed.files === null) return base("need-files", 1, "Which files should change?", { plan, detail: "The plan did not say which files to touch. Tell HACC, or ask it to plan again." });
    return base("approve-plan", 1, parsed.files.length ? "Approve the plan" : "Plan ready (no code change needed)", { plan });
  }

  const approval = query<{ scope_json: string }>("SELECT scope_json FROM approvals WHERE id=?", [ap.plan_approval_id])[0];
  const scopeFiles: string[] = approval ? (JSON.parse(approval.scope_json) as { files: string[] }).files : [];
  if (!scopeFiles.length) return base("analysis-done", 5, "Done: this task needed no code change", { detail: "The plan is under Agent results." });

  // ---- executing ----
  if (config.executorLevel === "off" || config.executorLevel === "dry-run")
    return base("executor-off", 2, "Turn on the executor to let an agent work", { blockers: [{ code: "executor-off", title: "The executor is switched off", how: [
      "Open the .env file in the HACC folder and add the line below. Use `apply` instead of `worktree` if you also want HACC to be able to merge the result.",
      "Restart HACC (stop `npm run dev`, start it again), then press Run again.",
      "Nothing is written to your project until you approve and merge."], copy: "HACC_EXECUTOR=apply" }] });
  const execRow = ap.execution_id ? query<Exec>("SELECT * FROM executions WHERE id=?", [ap.execution_id])[0] : undefined;
  if (!execRow) return base("start-agent", 2, "Starting the agent in an isolated copy", { auto: true });
  const exec = execRow;
  const executionInfo = { id: exec.id, status: exec.status, worktreePath: exec.worktree_path, target: ap.target ?? undefined };
  const rows = (listDispatches(exec.id) as Array<{ target: string; mode: string; status: string; error: string | null }>);
  const dispatches = rows.slice(0, 8).map(r => ({ target: r.target, status: r.status, error: r.error }));
  const withExec = (stage: Stage, step: number, title: string, extra: Partial<Assessment> = {}) => base(stage, step, title, { execution: executionInfo, dispatches, ...extra });

  if (exec.status === "discarded") return withExec("diff-rejected", 4, "This attempt was discarded", { detail: "Approve the plan again to start a fresh attempt." });
  if (exec.status === "applied") return withExec("done", 5, "Done: the change is merged", { detail: `Files: ${scopeFiles.join(", ")}` });

  if (exec.status === "prepared") {
    if (isBusy(exec.id) || rows.some(r => r.status === "running" || r.status === "queued"))
      return withExec("running", 2, "The agent is working…", { working: true, detail: "It edits an isolated copy of your project. You can close this window." });
    const last = rows[0];
    if (!last) return withExec("start-agent", 2, "Starting the agent in an isolated copy", { auto: true });
    if (last.mode === "manual") return withExec("manual-edit", 2, "Your turn: let your IDE agent do the edit", { manual: { worktreePath: exec.worktree_path!, workOrder: buildWorkOrder(exec.id) } });
    if (last.target === "auto-capture" && last.status === "failed") return withExec("capture-failed", 2, "The agent finished, but its result was refused", { error: last.error ?? undefined, detail: "Most often the agent changed a file outside the approved list, or changed nothing." });
    if (last.status === "failed") return withExec("agent-failed", 2, "The agent failed", { error: last.error ?? "Unknown error" });
    return withExec("running", 2, "Finishing up…", { working: true });
  }

  if (exec.status === "captured" && exec.diff_hash && exec.diff_approval_id) {
    const review = query<{ provider_id: string; verdict: string; text: string }>("SELECT provider_id,verdict,text FROM reviews WHERE execution_id=? AND diff_hash=? ORDER BY created_at DESC, rowid DESC LIMIT 1", [exec.id, exec.diff_hash])[0];
    const dap = query<{ status: string }>("SELECT status FROM approvals WHERE id=?", [exec.diff_approval_id])[0];
    const dscope = query<{ scope_json: string }>("SELECT scope_json FROM approvals WHERE id=?", [exec.diff_approval_id])[0];
    const diffFiles = dscope ? (JSON.parse(dscope.scope_json) as { files: string[] }).files : [];
    const diff = { files: diffFiles, text: (exec.diff_text ?? "").slice(0, 40_000), hash: exec.diff_hash, review: review ? { provider: review.provider_id, verdict: review.verdict, text: review.text } : undefined };
    const reviewer = ap.reviewer ? getProvider(ap.reviewer) : undefined;
    if (!review && reviewer?.available()) {
      if (planning.has(`r:${exec.id}`)) return withExec("running", 3, "A second model is reviewing the result…", { working: true, diff });
      return withExec("review-start", 3, "A second model reviews the result", { auto: true, diff });
    }
    if (dap?.status === "rejected" || dap?.status === "superseded") return withExec("diff-rejected", 4, "This result was rejected", { diff });
    if (dap?.status === "approved") {
      if (config.executorLevel !== "apply") return withExec("apply-disabled", 5, "Approved. Turn on merging to finish", { diff, blockers: [{ code: "apply-disabled", title: "Merging is switched off", how: ["Add the line below to .env and restart HACC. The approved result is kept until then (it expires after a while)."], copy: "HACC_EXECUTOR=apply" }] });
      return withExec("apply", 5, "Merge the approved result into your project?", { diff });
    }
    return withExec("approve-diff", 4, "Check the result and approve it", { diff });
  }
  return withExec("error", 2, "Unexpected state", { error: `Execution is '${exec.status}'.` });
}

// ---------- doing things ----------
const requireStage = (a: Assessment, ...ok: Stage[]) => { if (!ok.includes(a.stage)) throw new Error(`Not possible now (the task is at: ${a.stage}).`); };

export type Action =
  | { action: "advance"; target?: string }
  | { action: "retry" } | { action: "replan" }
  | { action: "set-project"; projectId: string }
  | { action: "approve-plan"; files: string[]; target?: string; extra?: string }
  | { action: "manual-done" }
  | { action: "approve-diff" } | { action: "reject-diff" }
  | { action: "apply"; confirmDiffHash: string }
  | { action: "restart" };

function startPlanning(taskId: string) {
  const provider = pickPlanner();
  if (!provider) throw new Error("No AI model is connected.");
  planning.add(taskId);
  audit("autopilot.plan_started", { taskId, provider: provider.id });
  void runAgent(taskId, "architect", provider.id, { includeContext: true, autoPick: true, agentic: Boolean(provider.runWithTools), extraSystem: PLAN_RULES })
    .catch(() => undefined)   // the failure is stored on the agent run and shown by assess()
    .finally(() => planning.delete(taskId));
}

const advancing = new Set<string>();
export async function act(taskId: string, a: Action): Promise<Assessment> {
  const cur = assess(taskId);
  // The page may ask twice at once (re-renders); the second request must not start a second agent.
  if (a.action === "advance") { if (advancing.has(taskId)) return cur; advancing.add(taskId); }
  try {
    switch (a.action) {
      case "retry": setAp(taskId, { last_error: null }); break;
      case "set-project": {
        requireStage(cur, "need-project");
        if (!query("SELECT id FROM projects WHERE id=?", [a.projectId]).length) throw new Error("Project not found.");
        run("UPDATE tasks SET project_id=?,updated_at=? WHERE id=?", [a.projectId, now(), taskId]); break;
      }
      case "replan": requireStage(cur, "plan-failed", "need-files", "approve-plan", "no-provider"); startPlanning(taskId); break;
      case "advance": {
        if (!cur.auto) break;
        if (cur.stage === "plan-start") startPlanning(taskId);
        else if (cur.stage === "start-agent") await startAgent(taskId, a.target);
        else if (cur.stage === "review-start") await doReview(taskId);
        break;
      }
      case "approve-plan": {
        requireStage(cur, "approve-plan", "need-files", "no-provider", "plan-failed", "plan-start");
        const { files, rejected } = cleanFiles(a.files);
        if (rejected.length) throw new Error(`These paths are not allowed: ${rejected.join(", ")}`);
        const task = query<Task>("SELECT * FROM tasks WHERE id=?", [taskId])[0]!;
        const planText = cur.plan?.text || task.request;
        const ap = createApproval(taskId, planText, files);
        decideApproval(ap.id, true);       // this call IS the human's explicit click
        const extra = (a.extra ?? "").trim().slice(0, 4000);
        const before = getAp(taskId);
        setAp(taskId, { plan_approval_id: ap.id, execution_id: null, target: a.target && a.target !== "auto" ? a.target : before.target, extra_instructions: extra ? redact(extra) : null });
        audit("autopilot.plan_approved", { taskId, approvalId: ap.id, files, extraInstructions: Boolean(extra) }); break;
      }
      case "manual-done": {
        requireStage(cur, "manual-edit", "capture-failed", "agent-failed");
        await captureExecution(cur.execution!.id); break;
      }
      case "approve-diff": {
        requireStage(cur, "approve-diff");
        const e = query<Exec>("SELECT * FROM executions WHERE id=?", [cur.execution!.id])[0]!;
        decideApproval(e.diff_approval_id!, true, e.diff_hash!); break;
      }
      case "reject-diff": {
        requireStage(cur, "approve-diff");
        const e = query<Exec>("SELECT * FROM executions WHERE id=?", [cur.execution!.id])[0]!;
        decideApproval(e.diff_approval_id!, false); break;
      }
      case "apply": {
        requireStage(cur, "apply");
        await applyExecution(cur.execution!.id, a.confirmDiffHash); break;
      }
      case "restart": {
        if (cur.execution && cur.execution.status !== "applied") await discardExecution(cur.execution.id).catch(() => undefined);
        setAp(taskId, { plan_approval_id: null, execution_id: null, last_error: null }); break;
      }
    }
  } catch (e) {
    if (a.action === "advance") setAp(taskId, { last_error: errText(e) }); else throw e;
  } finally { if (a.action === "advance") advancing.delete(taskId); }
  return assess(taskId);
}

async function startAgent(taskId: string, requested?: string) {
  const ap = getAp(taskId);
  const target = pickTarget(requested ?? ap.target ?? undefined);
  const approvalId = ap.plan_approval_id!;
  const x = await createExecution(approvalId);
  const reviewer = pickReviewer(target.id);
  setAp(taskId, { execution_id: x.id, target: target.id, reviewer: reviewer?.id ?? null });
  const isCli = target.id === "claude-code" || target.id === "codex";
  startDispatch(x.id, target.id, isCli ? { autoCapture: true, reviewProvider: reviewer?.id, fixWith: reviewer ? target.id : undefined } : {});
  audit("autopilot.agent_started", { taskId, executionId: x.id, target: target.id, reason: target.reason, reviewer: reviewer?.id });
}

async function doReview(taskId: string) {
  const ap = getAp(taskId); if (!ap.execution_id || !ap.reviewer) return;
  planning.add(`r:${ap.execution_id}`);
  try { await reviewExecution(ap.execution_id, ap.reviewer); }
  catch (e) { setAp(taskId, { reviewer: null }); audit("autopilot.review_skipped", { taskId, error: errText(e) }); }   // never block the person on a flaky reviewer
  finally { planning.delete(`r:${ap.execution_id}`); }
}
