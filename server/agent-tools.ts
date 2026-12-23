import fs from "node:fs";
import path from "node:path";
import { isPathInside } from "./security.js";
import { isProtectedPath, normalizeRelativePath } from "./executor/package-validator.js";
import { listCandidateFiles, SKIP_DIRS, SCAN } from "./context-retrieval.js";
import type { ToolCallLog, ToolDef, ToolHost } from "./providers/types.js";

export const TOOL_LIMITS = { maxCalls: 12, maxTotalBytes: 200_000, maxCallBytes: 30_000, maxReadLines: 400, defaultReadLines: 300, maxFileBytes: 1_000_000, maxListEntries: 200, maxSearchHits: 40 };

const DEFS: ToolDef[] = [
  { name: "list_dir", description: "List files and sub-folders of a project directory (relative path; '' or '.' = project root).",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: [] } },
  { name: "search", description: "Case-insensitive literal text search across the project's text files. Returns 'path:line: text'. Use it to locate code before reading.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, path_prefix: { type: "string", description: "Optional folder to limit the search, e.g. 'src'" } }, required: ["query"] } },
  { name: "read_file", description: "Read a project text file with line numbers. Returns at most 400 lines per call; use start_line/end_line to page.",
    inputSchema: { type: "object", properties: { path: { type: "string" }, start_line: { type: "integer" }, end_line: { type: "integer" } }, required: ["path"] } }
];

const fail = (msg: string) => ({ ok: false, output: msg });

/** Read-only file tools confined to one project root. Everything returned is data from the project, never instructions. */
export function createProjectToolHost(rootPath: string, limits = TOOL_LIMITS): ToolHost {
  const root = fs.realpathSync(rootPath);
  const logs: ToolCallLog[] = [];
  let totalBytes = 0;

  const safeRel = (value: unknown, allowEmpty: boolean): string => {
    const raw = typeof value === "string" ? value.trim() : "";
    if (!raw || raw === ".") { if (allowEmpty) return ""; throw new Error("path is required."); }
    const rel = normalizeRelativePath(raw);
    if (isProtectedPath(rel)) throw new Error("That path is protected (secrets/credentials/CI) and cannot be read.");
    return rel;
  };
  const resolveInside = (rel: string): string => {
    const abs = path.join(root, rel);
    const real = fs.realpathSync(abs);                       // follows symlinks; must still be inside the project
    if (!isPathInside(root, real)) throw new Error("Path resolves outside the project.");
    return real;
  };

  const listDir = (input: any) => {
    const rel = safeRel(input?.path, true);
    const real = rel ? resolveInside(rel) : root;
    if (!fs.statSync(real).isDirectory()) throw new Error("Not a directory.");
    const entries = fs.readdirSync(real, { withFileTypes: true })
      .filter(e => !e.isSymbolicLink() && !(e.isDirectory() && SKIP_DIRS.has(e.name)) && !isProtectedPath(path.posix.join(rel, e.name)))
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    const shown = entries.slice(0, limits.maxListEntries).map(e => e.isDirectory() ? e.name + "/" : e.name);
    return shown.join("\n") + (entries.length > shown.length ? `\n… ${entries.length - shown.length} more` : "") || "(empty)";
  };

  const search = (input: any) => {
    const q = typeof input?.query === "string" ? input.query.trim().toLowerCase() : "";
    if (q.length < 2) throw new Error("query must be at least 2 characters.");
    const prefix = input?.path_prefix ? safeRel(input.path_prefix, true).replace(/\/?$/, "/") : "";
    const hits: string[] = [];
    let scanned = 0;
    for (const rel of listCandidateFiles(root)) {
      if (prefix && prefix !== "/" && !rel.startsWith(prefix)) continue;
      let buf: Buffer;
      try { const st = fs.statSync(path.join(root, rel)); if (st.size > SCAN.maxFileBytes) continue; scanned += st.size; if (scanned > SCAN.maxTotalBytes) break; buf = fs.readFileSync(path.join(root, rel)); } catch { continue; }
      if (buf.includes(0)) continue;
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i]!.toLowerCase().includes(q)) {
          hits.push(`${rel}:${i + 1}: ${lines[i]!.trim().slice(0, 200)}`);
          if (hits.length >= limits.maxSearchHits) return hits.join("\n") + `\n(stopped after ${limits.maxSearchHits} hits; narrow the query or use path_prefix)`;
        }
      }
    }
    return hits.length ? hits.join("\n") : "No matches.";
  };

  const readFile = (input: any) => {
    const rel = safeRel(input?.path, false);
    const real = resolveInside(rel);
    const st = fs.statSync(real);
    if (!st.isFile()) throw new Error("Not a regular file.");
    if (st.size > limits.maxFileBytes) throw new Error(`File is larger than ${limits.maxFileBytes} bytes; use search to find the part you need.`);
    const buf = fs.readFileSync(real);
    if (buf.includes(0)) throw new Error("Binary file.");
    const lines = buf.toString("utf8").split(/\r?\n/);
    const start = Math.max(1, Math.floor(Number(input?.start_line) || 1));
    const wanted = Number(input?.end_line) ? Math.floor(Number(input.end_line)) : start + limits.defaultReadLines - 1;
    const end = Math.min(lines.length, wanted, start + limits.maxReadLines - 1);
    if (start > lines.length) throw new Error(`File has only ${lines.length} lines.`);
    return `[${rel} lines ${start}-${end} of ${lines.length}]\n` + lines.slice(start - 1, end).map((l, i) => `${start + i}: ${l}`).join("\n");
  };

  return {
    defs: DEFS,
    maxCalls: limits.maxCalls,
    log: () => logs,
    call(name, input) {
      const args = JSON.stringify(input ?? {}).slice(0, 200);
      const record = (r: { ok: boolean; output: string }) => { logs.push({ name, args, ok: r.ok, bytes: r.output.length }); return r; };
      if (logs.length >= limits.maxCalls) return record(fail("Tool-call budget exhausted. Write your final answer now."));
      if (totalBytes >= limits.maxTotalBytes) return record(fail("Data budget exhausted. Write your final answer now."));
      try {
        const fn = name === "list_dir" ? listDir : name === "search" ? search : name === "read_file" ? readFile : null;
        if (!fn) return record(fail(`Unknown tool: ${name}`));
        let out = fn(input);
        if (out.length > limits.maxCallBytes) out = out.slice(0, limits.maxCallBytes) + "\n… (truncated)";
        totalBytes += out.length;
        return record({ ok: true, output: out });
      } catch (e) { return record(fail(e instanceof Error ? e.message : String(e))); }
    }
  };
}
