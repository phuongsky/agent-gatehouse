/**
 * Export results / tasks to Markdown files.
 * Read-only on the database; the only write is a new .md file in a folder the user chose
 * (never overwrites, never leaves the folder, content passes through redact()).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { config } from "./config.js";
import { query } from "./db.js";
import { redact } from "./chat-hub/redact.js";

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_FILES = 20;
const DIFF_CAP = 60_000;

export function exportsDir(): string { return path.join(config.dataDir, "exports"); }

/** Letters of any language, digits, space and . _ - only; always ends in .md; at most 80 characters. */
export function safeFileName(name: string): string {
  let base = String(name ?? "").normalize("NFC").replace(/\.md$/i, "");
  base = base.replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").replace(/^[ .]+|[ .]+$/g, "");
  base = base.slice(0, 77).replace(/[ .]+$/g, "");
  if (!base || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base)) base = "export";
  return `${base}.md`;
}

const BLOCKED_SEGMENTS = new Set([".git", ".ssh", ".gnupg", ".aws", ".kube", ".docker", "node_modules"]);
function systemDirs(): string[] {
  return process.platform === "win32"
    ? [process.env.SystemRoot, process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramData].filter(Boolean) as string[]
    : ["/etc", "/bin", "/sbin", "/usr", "/lib", "/lib64", "/boot", "/dev", "/proc", "/sys", "/var", "/root", "/System", "/Library", "/private"];
}
const inside = (parent: string, child: string) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

/** Validate a folder the user picked or typed. Returns its real path. */
export function assertSaveFolder(dir: string): string {
  if (typeof dir !== "string" || !dir.trim() || dir.length > 500 || dir.includes("\0")) throw new Error("Choose a folder to save into.");
  if (!path.isAbsolute(dir)) throw new Error("Use a full folder path (for example C:\\Users\\you\\Documents\\notes).");
  let real: string;
  try { real = fs.realpathSync(path.resolve(dir)); } catch { throw new Error("That folder does not exist."); }
  if (!fs.statSync(real).isDirectory()) throw new Error("That path is not a folder.");
  if (path.parse(real).root === real) throw new Error("Choose a folder, not a whole drive.");
  if (real === path.resolve(os.homedir())) throw new Error("Choose a folder inside your home folder (for example Documents), not the home folder itself.");
  // Check the typed path too: a link that points somewhere harmless must not hide a blocked name.
  for (const p of [real, path.resolve(dir)]) {
    if (p.split(/[\\/]+/).some(s => BLOCKED_SEGMENTS.has(s.toLowerCase()))) throw new Error("Exports are not saved into .git, .ssh, node_modules or similar folders.");
    if (systemDirs().some(s => inside(path.resolve(s), p) && !inside(path.resolve(os.homedir()), p))) throw new Error("Exports are not saved into system folders.");
  }
  return real;
}

export type Dest = { kind: "exports" } | { kind: "folder"; dir: string };
export interface ExportFile { name: string; markdown: string }
export interface Saved { path: string; name: string; bytes: number }

function writeNew(dir: string, wanted: string, content: string): Saved {
  const ext = ".md"; const stem = wanted.slice(0, -ext.length);
  for (let i = 1; i < 200; i++) {
    const name = i === 1 ? wanted : `${stem} (${i})${ext}`;
    const full = path.join(dir, name);
    if (path.dirname(full) !== dir) throw new Error("Invalid file name.");
    try { fs.writeFileSync(full, content, { encoding: "utf8", flag: "wx" }); return { path: full, name, bytes: Buffer.byteLength(content) }; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
  throw new Error("Too many files with that name; choose another name.");
}

export function saveMarkdown(files: ExportFile[], dest: Dest): Saved[] {
  if (!files.length || files.length > MAX_FILES) throw new Error(`Export 1 to ${MAX_FILES} files at a time.`);
  let dir: string;
  if (dest.kind === "exports") { dir = exportsDir(); fs.mkdirSync(dir, { recursive: true }); dir = fs.realpathSync(dir); }
  else dir = assertSaveFolder(dest.dir);
  const prepared = files.map(f => {
    const content = redact(String(f.markdown ?? ""));
    if (!content.trim()) throw new Error(`"${f.name}" is empty.`);
    if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new Error(`"${f.name}" is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
    return { name: safeFileName(f.name), content };
  });
  return prepared.map(p => writeNew(dir, p.name, p.content));
}

// ---------- markdown builders ----------
/** A code fence longer than any run of backticks inside the text, so the content cannot close it early. */
export function fence(text: string, lang = ""): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(m => m.length));
  const f = "`".repeat(longest + 1);
  return `${f}${lang}\n${text.replace(/\s+$/, "")}\n${f}`;
}
const yaml = (s: string) => JSON.stringify(String(s).replace(/[\r\n]+/g, " "));
const stampName = () => new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");

export function frontMatter(fields: Record<string, string | undefined>): string {
  return ["---", ...Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${yaml(v!)}`), "---", ""].join("\n");
}

interface TaskRow { id: string; title: string; request: string; status: string; project_id: string | null; created_at: string }
interface RunRow { id: string; agent_id: string; provider_id: string; status: string; output: string | null; error: string | null; started_at: string }

export function runMarkdown(taskId: string, runId: string): { markdown: string; suggestedName: string } {
  const task = query<TaskRow>("SELECT * FROM tasks WHERE id=?", [taskId])[0];
  if (!task) throw new Error("Task not found.");
  const r = query<RunRow>("SELECT * FROM agent_runs WHERE id=? AND task_id=?", [runId, taskId])[0];
  if (!r) throw new Error("That result does not belong to this task.");
  const md = [
    frontMatter({ title: `${r.agent_id} result: ${task.title}`, source: "HACC agent result", task_id: task.id, run_id: r.id, agent: r.agent_id, provider: r.provider_id, status: r.status, started_at: r.started_at, exported_at: new Date().toISOString() }),
    `# ${task.title} — ${r.agent_id}`, "",
    `> Agent \`${r.agent_id}\` via \`${r.provider_id}\`, status **${r.status}**, ${r.started_at}`, "",
    "## Request", "", task.request.trim(), "",
    "## Result", "", r.output?.trim() ? r.output.trim() : r.error ? `_No output. Error:_\n\n${fence(r.error)}` : "_No output._", ""
  ].join("\n");
  return { markdown: redact(md), suggestedName: safeFileName(`${task.title} - ${r.agent_id} - ${stampName()}`) };
}

export function taskMarkdown(taskId: string, opts: { runIds?: string[]; includeDiff?: boolean } = {}): { markdown: string; suggestedName: string } {
  const task = query<TaskRow>("SELECT * FROM tasks WHERE id=?", [taskId])[0];
  if (!task) throw new Error("Task not found.");
  const project = task.project_id ? query<{ name: string; root_path: string }>("SELECT name,root_path FROM projects WHERE id=?", [task.project_id])[0] : undefined;
  let runs = query<RunRow>("SELECT * FROM agent_runs WHERE task_id=? ORDER BY started_at", [taskId]);
  if (opts.runIds) runs = runs.filter(r => opts.runIds!.includes(r.id));
  const parts: string[] = [
    frontMatter({ title: task.title, source: "HACC task", task_id: task.id, project: project?.name, status: task.status, created_at: task.created_at, exported_at: new Date().toISOString() }),
    `# ${task.title}`, "", "## Request", "", task.request.trim(), ""
  ];
  parts.push("## Agent results", "");
  if (!runs.length) parts.push("_No agent runs yet._", "");
  for (const r of runs) parts.push(`### ${r.agent_id} (${r.provider_id}) — ${r.status}`, "", `_${r.started_at}_`, "", r.output?.trim() ? r.output.trim() : r.error ? `_No output. Error:_\n\n${fence(r.error)}` : "_No output._", "");

  const sk = query<{ name: string; scope: string }>("SELECT name,scope FROM task_skills WHERE task_id=? ORDER BY created_at", [taskId]);
  if (sk.length) parts.push("## Skills used", "", ...sk.map(k => `- ${k.name} (${k.scope})`), "");

  const approvals = query<{ id: string; status: string; created_at: string; decided_at: string | null; plan_hash: string }>("SELECT id,status,created_at,decided_at,plan_hash FROM approvals WHERE task_id=? ORDER BY created_at", [taskId]);
  if (approvals.length) parts.push("## Approvals", "", ...approvals.map(a => `- \`${a.id.slice(0, 8)}\` ${a.status} (created ${a.created_at}${a.decided_at ? `, decided ${a.decided_at}` : ""}) plan hash \`${a.plan_hash.slice(0, 12)}\``), "");

  const execs = query<{ id: string; status: string; base_commit: string; tip_commit: string | null; diff_hash: string | null; diff_text: string | null; scope_json: string }>("SELECT id,status,base_commit,tip_commit,diff_hash,diff_text,scope_json FROM executions WHERE task_id=? ORDER BY created_at", [taskId]);
  if (execs.length) {
    parts.push("## Executions", "");
    for (const e of execs) {
      let scope = ""; try { scope = (JSON.parse(e.scope_json)?.allowedFiles ?? JSON.parse(e.scope_json)?.files ?? []).join(", "); } catch { /* ignore */ }
      parts.push(`### Execution \`${e.id.slice(0, 8)}\` — ${e.status}`, "", `- Base commit: \`${e.base_commit.slice(0, 12)}\``, ...(e.diff_hash ? [`- Diff hash: \`${e.diff_hash.slice(0, 16)}\``] : []), ...(scope ? [`- Allowed files: ${scope}`] : []), "");
      if (opts.includeDiff && e.diff_text) {
        const d = e.diff_text.length > DIFF_CAP ? `${e.diff_text.slice(0, DIFF_CAP)}\n… (diff cut at ${DIFF_CAP} characters)` : e.diff_text;
        parts.push("<details><summary>Diff</summary>", "", fence(d, "diff"), "", "</details>", "");
      }
      for (const rv of query<{ verdict: string; provider_id: string; text: string; created_at: string }>("SELECT verdict,provider_id,text,created_at FROM reviews WHERE execution_id=? ORDER BY created_at", [e.id]))
        parts.push(`**Review (${rv.provider_id}): ${rv.verdict}**`, "", rv.text.trim(), "");
    }
  }
  return { markdown: redact(parts.join("\n")), suggestedName: safeFileName(`${task.title} - ${stampName()}`) };
}
