import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { query, run } from "../db.js";
import { config } from "../config.js";
import { redact } from "../chat-hub/redact.js";
import { getTarget, type Target } from "./targets.js";

const now = () => new Date().toISOString();
const audit = (type: string, details: unknown) =>
  run("INSERT INTO audit_events(event_type,actor,details_json,created_at) VALUES(?,?,?,?)", [type, "local-user", JSON.stringify(details), now()]);
const OUT_CAP = 20_000;

type Exec = { id: string; task_id: string; status: string; scope_json: string; worktree_path: string | null; expires_at: string };
function loadExec(id: string): Exec {
  const e = query<Exec>("SELECT * FROM executions WHERE id=?", [id])[0];
  if (!e) throw new Error("Execution not found.");
  return e;
}
function assertDispatchable(e: Exec) {
  if (config.executorLevel !== "worktree" && config.executorLevel !== "apply") throw new Error(`Executor level '${config.executorLevel}' does not allow dispatching work. Use worktree or apply.`);
  if (e.status !== "prepared") throw new Error("Execution is not in 'prepared' state.");
  if (!e.worktree_path) throw new Error("Execution has no worktree.");
  if (new Date(e.expires_at).getTime() < Date.now()) throw new Error("Execution has expired.");
}

/** Markdown an agent can follow. Contains the task, the approved file scope and the rules, never secrets. */
export function buildWorkOrder(execId: string): string {
  const e = loadExec(execId);
  const task = query<any>("SELECT * FROM tasks WHERE id=?", [e.task_id])[0];
  const files: string[] = (JSON.parse(e.scope_json) as { files: string[] }).files;
  const plan = query<{ output: string }>("SELECT output FROM agent_runs WHERE task_id=? AND agent_id='architect' AND status='completed' ORDER BY started_at DESC LIMIT 1", [e.task_id])[0]?.output;
  return redact([
    `# Work order ${execId.slice(0, 8)}: ${task?.title ?? ""}`,
    "", "## Task", task?.request ?? "",
    plan ? `\n## Approved plan (from the architect agent)\n${plan.slice(0, 12_000)}` : "",
    "\n## Files you may change (approved scope)", ...files.map(f => `- ${f}`),
    "\n## Rules",
    "- Work only inside this folder (a git worktree). Do not touch any other directory.",
    "- Change only the files listed above. Changes to any other file are rejected and discarded.",
    "- Do not run git commit, push, merge or checkout; do not install packages or change config/CI files.",
    "- When finished, reply with a short summary of what you changed and anything you were unsure about.",
  ].filter(x => x !== undefined).join("\n"));
}

export function listDispatches(execId: string) {
  return query("SELECT id,target,mode,status,output,error,started_at,finished_at FROM dispatches WHERE execution_id=? ORDER BY started_at DESC", [execId]);
}

export function startDispatch(execId: string, targetId: string) {
  const target = getTarget(targetId);
  const e = loadExec(execId);
  assertDispatchable(e);
  if (query("SELECT id FROM dispatches WHERE execution_id=? AND status='running'", [execId]).length) throw new Error("An agent is already running on this execution.");
  const id = randomUUID();
  const order = buildWorkOrder(execId);
  if (target.kind === "manual") {
    run("INSERT INTO dispatches(id,execution_id,target,mode,status,started_at) VALUES(?,?,?,?,?,?)", [id, execId, target.id, "manual", "awaiting-manual", now()]);
    audit("dispatch.manual", { id, execId, target: target.id });
    return { id, mode: "manual" as const, status: "awaiting-manual", worktreePath: e.worktree_path, workOrder: order,
      next: "Open worktreePath as a folder in your IDE, paste the work order into the agent's chat, let it edit, then press Capture diff." };
  }
  if (!config.allowCli) throw new Error("CLI agents are disabled. Set HACC_ALLOW_CLI=true in .env after reading docs/security.md, then restart.");
  run("INSERT INTO dispatches(id,execution_id,target,mode,status,started_at) VALUES(?,?,?,?,?,?)", [id, execId, target.id, "cli", "running", now()]);
  audit("dispatch.started", { id, execId, target: target.id, cwd: e.worktree_path });
  void runCli(id, execId, target, e.worktree_path!, order);
  return { id, mode: "cli" as const, status: "running", worktreePath: e.worktree_path };
}

function runCli(id: string, execId: string, target: Target, cwd: string, prompt: string): Promise<void> {
  return new Promise(resolve => {
    let out = "", err = "", settled = false;
    const finish = (status: "done" | "failed", error?: string) => {
      if (settled) return; settled = true; clearTimeout(timer);
      run("UPDATE dispatches SET status=?,output=?,error=?,finished_at=? WHERE id=?", [status, redact(out).slice(-OUT_CAP), error ? redact(error).slice(0, 2000) : null, now(), id]);
      audit(status === "done" ? "dispatch.finished" : "dispatch.failed", { id, execId, target: target.id, error });
      resolve();
    };
    // On Windows npm shims are .cmd files that cannot be spawned without a shell; args are fixed constants, the prompt goes via stdin.
    const child = spawn(target.command!, target.args!, { cwd, shell: process.platform === "win32", windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish("failed", `Timed out after ${Math.round(config.dispatchTimeoutMs / 1000)}s and was stopped.`); }, config.dispatchTimeoutMs);
    child.stdout.setEncoding("utf8").on("data", x => { out += x; if (out.length > OUT_CAP * 4) out = out.slice(-OUT_CAP * 2); });
    child.stderr.setEncoding("utf8").on("data", x => { err += x; if (err.length > 20_000) err = err.slice(-10_000); });
    child.on("error", e => finish("failed", `Could not start '${target.command}': ${e.message}`));
    child.on("close", code => code === 0 ? finish("done") : finish("failed", `exit ${code}: ${err.slice(-800)}`));
    child.stdin.on("error", () => undefined);
    child.stdin.end(prompt);
  });
}

/** On startup any 'running' dispatch belongs to a process that no longer exists. */
export function failOrphanDispatches() {
  run("UPDATE dispatches SET status='failed',error='HACC restarted while the agent was running.',finished_at=? WHERE status='running'", [now()]);
}
