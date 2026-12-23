import fs from "node:fs";
import path from "node:path";
import type { ChatMessage, ChatSession, SessionRef } from "./types.js";

const MAX_BYTES = 30 * 1024 * 1024;
const MAX_MESSAGES = 2000;
const HEAD_BYTES = 256 * 1024;

function readText(file: string, maxBytes = MAX_BYTES): string {
  const st = fs.statSync(file);
  if (st.size > maxBytes) throw new Error(`File is larger than ${Math.round(maxBytes / 1048576)} MB; skipped.`);
  return fs.readFileSync(file, "utf8");
}
function readHead(file: string): string {
  const fd = fs.openSync(file, "r");
  try { const buf = Buffer.alloc(HEAD_BYTES); const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0); return buf.subarray(0, n).toString("utf8"); }
  finally { fs.closeSync(fd); }
}
function* jsonLines(text: string): Generator<any> {
  for (const line of text.split("\n")) {
    const t = line.trim(); if (!t) continue;
    try { yield JSON.parse(t); } catch { /* tolerate partial / foreign lines */ }
  }
}
const clip = (s: string, n = 80) => { const one = s.replace(/\s+/g, " ").trim(); return one.length > n ? one.slice(0, n - 1) + "…" : one; };
const isoOr = (v: unknown, fb: string) => { const d = typeof v === "number" || typeof v === "string" ? new Date(v) : null; return d && !isNaN(+d) ? d.toISOString() : fb; };

// ---------- Claude Code: ~/.claude/projects/<cwd-slug>/<session>.jsonl ----------
function claudeBlocks(content: unknown, role: "user" | "assistant", ts?: string): ChatMessage[] {
  if (typeof content === "string") return content.trim() ? [{ role, text: content, ts }] : [];
  if (!Array.isArray(content)) return [];
  const out: ChatMessage[] = [];
  for (const b of content) {
    if (b?.type === "text" && typeof b.text === "string" && b.text.trim()) out.push({ role, text: b.text, ts });
    else if (b?.type === "tool_use") out.push({ role: "tool", text: `[tool call: ${b.name ?? "?"}]`, ts });
    else if (b?.type === "tool_result") out.push({ role: "tool", text: "[tool result]", ts });
    // "thinking" blocks are intentionally dropped.
  }
  return out;
}
export function parseClaudeCode(text: string): { messages: ChatMessage[]; cwd?: string } {
  const messages: ChatMessage[] = []; let cwd: string | undefined;
  for (const e of jsonLines(text)) {
    if (!cwd && typeof e.cwd === "string") cwd = e.cwd;
    if ((e.type !== "user" && e.type !== "assistant") || e.isSidechain || e.isMeta) continue;
    const role = e.message?.role === "assistant" ? "assistant" : "user";
    messages.push(...claudeBlocks(e.message?.content, role, e.timestamp));
    if (messages.length >= MAX_MESSAGES) break;
  }
  return { messages, cwd };
}

// ---------- Codex CLI: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl ----------
const CODEX_INJECTED = /^\s*(<environment_context>|<user_instructions>|# AGENTS\.md|<permissions)/;
export function parseCodex(text: string): { messages: ChatMessage[]; cwd?: string } {
  const viaResponse: ChatMessage[] = [], viaEvents: ChatMessage[] = []; let cwd: string | undefined;
  for (const e of jsonLines(text)) {
    const p = e.payload ?? e; const ts = e.timestamp;
    if (e.type === "session_meta" || p?.type === "session_meta") { if (typeof p.cwd === "string") cwd = p.cwd; continue; }
    if (e.type === "response_item" && p?.type === "message" && (p.role === "user" || p.role === "assistant")) {
      const t = (Array.isArray(p.content) ? p.content : []).map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("\n").trim();
      if (t && !(p.role === "user" && CODEX_INJECTED.test(t))) viaResponse.push({ role: p.role, text: t, ts });
    } else if (e.type === "event_msg") {
      if (p?.type === "user_message" && typeof p.message === "string" && p.message.trim()) viaEvents.push({ role: "user", text: p.message, ts });
      if (p?.type === "agent_message" && typeof p.message === "string" && p.message.trim()) viaEvents.push({ role: "assistant", text: p.message, ts });
    }
  }
  // Both streams describe the same turns; prefer response items, fall back to events for older/newer formats.
  return { messages: (viaResponse.length ? viaResponse : viaEvents).slice(0, MAX_MESSAGES), cwd };
}

// ---------- Cline / Roo Code / Kilo Code: <globalStorage>/<ext>/tasks/<id>/ ----------
const stripEnv = (s: string) => s.replace(/<environment_details>[\s\S]*?<\/environment_details>/g, "").trim();
const taskTag = (s: string) => /<task>\s*([\s\S]*?)\s*<\/task>/.exec(s)?.[1];
export function parseClineHistory(json: string): ChatMessage[] {
  let arr: any; try { arr = JSON.parse(json); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  const out: ChatMessage[] = [];
  for (const m of arr) {
    if (m?.role !== "user" && m?.role !== "assistant") continue;
    const parts = typeof m.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m.content) ? m.content : [];
    for (const c of parts) {
      if (c?.type === "text" && typeof c.text === "string") {
        let t = m.role === "user" ? (taskTag(c.text) ?? stripEnv(c.text)) : c.text;
        t = t.trim();
        if (t) out.push({ role: m.role, text: t });
      } else if (c?.type === "tool_use") out.push({ role: "tool", text: `[tool call: ${c.name ?? "?"}]` });
      else if (c?.type === "tool_result") out.push({ role: "tool", text: "[tool result]" });
    }
    if (out.length >= MAX_MESSAGES) break;
  }
  return out;
}

// ---------- Antigravity: ~/.gemini/antigravity*/brain/<id>/*.md (raw chat is binary protobuf, not read) ----------
const BRAIN_FILES = ["task.md", "implementation_plan.md", "walkthrough.md"];
export function readBrain(dir: string): ChatMessage[] {
  const out: ChatMessage[] = [];
  let names: string[] = []; try { names = fs.readdirSync(dir); } catch { return out; }
  const md = names.filter(n => n.endsWith(".md") && !n.startsWith(".")).sort((a, b) => (BRAIN_FILES.indexOf(a) + 99) % 99 - (BRAIN_FILES.indexOf(b) + 99) % 99 || a.localeCompare(b));
  for (const n of md.slice(0, 20)) {
    try { const st = fs.statSync(path.join(dir, n)); out.push({ role: "assistant", text: `## ${n}\n\n${readText(path.join(dir, n), 1024 * 1024)}`, ts: st.mtime.toISOString() }); } catch { /* skip unreadable */ }
  }
  return out;
}

// ---------- listing (cheap: stat + first bytes) ----------
export function describe(ref: SessionRef, id: string): ChatSession | null {
  try {
    const iso = new Date(ref.mtimeMs).toISOString();
    if (ref.kind === "jsonl") {
      const head = readHead(ref.file);
      const parsed = ref.source === "codex" ? parseCodex(head) : parseClaudeCode(head);
      const first = parsed.messages.find(m => m.role === "user");
      return { id, source: ref.source, origin: ref.origin, cwd: parsed.cwd, updatedAt: iso, title: clip(first?.text ?? path.basename(ref.file)) };
    }
    if (ref.kind === "cline-task") {
      const hist = path.join(ref.file, "api_conversation_history.json");
      const msgs = parseClineHistory(readText(hist, 8 * 1024 * 1024));
      const first = msgs.find(m => m.role === "user");
      return { id, source: ref.source, origin: ref.origin, updatedAt: iso, messageCount: msgs.filter(m => m.role !== "tool").length, title: clip(first?.text ?? path.basename(ref.file)) };
    }
    const msgs = readBrain(ref.file);
    const heading = /^#\s+(.+)$/m.exec(msgs.map(m => m.text).join("\n"))?.[1];
    return { id, source: "antigravity", origin: ref.origin, updatedAt: iso, messageCount: msgs.length, title: clip(heading ?? path.basename(ref.file)), note: "Plans/tasks/walkthroughs only. Antigravity's raw chat is binary and not readable." };
  } catch { return null; }
}

export function readMessages(ref: SessionRef): { messages: ChatMessage[]; cwd?: string } {
  if (ref.kind === "jsonl") return ref.source === "codex" ? parseCodex(readText(ref.file)) : parseClaudeCode(readText(ref.file));
  if (ref.kind === "cline-task") return { messages: parseClineHistory(readText(path.join(ref.file, "api_conversation_history.json"))) };
  return { messages: readBrain(ref.file) };
}
