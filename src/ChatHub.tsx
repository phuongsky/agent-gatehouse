import { useState } from "react";
import { MessagesSquare } from "lucide-react";
import { ExportModal } from "./Export";

type Call = <T>(url: string, init?: RequestInit) => Promise<T>;
interface Sess { id: string; source: string; origin?: string; title: string; cwd?: string; updatedAt: string; messageCount?: number; note?: string }
interface Status { enabled: boolean; roots: Array<{ source: string; origin?: string; path: string; exists: boolean }> }
const LABEL: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", cline: "Cline", "roo-code": "Roo Code", "kilo-code": "Kilo Code", antigravity: "Antigravity" };

export function ChatHub({ call }: { call: Call }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [sessions, setSessions] = useState<Sess[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [q, setQ] = useState(""); const [source, setSource] = useState("");
  const [assistantOnly, setAssistantOnly] = useState(true); const [lastN, setLastN] = useState("");
  const [bundle, setBundle] = useState(""); const [info, setInfo] = useState(""); const [busy, setBusy] = useState(false); const [exporting, setExporting] = useState(false);

  async function load() {
    setBusy(true); setInfo(""); setBundle("");
    try {
      const st = await call<Status>("/chats/status"); setStatus(st);
      if (!st.enabled) { setSessions([]); return; }
      const qs = new URLSearchParams(); if (q.trim()) qs.set("q", q.trim()); if (source) qs.set("source", source);
      setSessions(await call<Sess[]>(`/chats/sessions?${qs}`));
    } catch (e) { setInfo(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function makeBundle() {
    setBusy(true); setInfo("");
    try {
      const r = await call<{ markdown: string; chars: number; truncated: boolean }>("/chats/bundle", { method: "POST", body: JSON.stringify({ sessions: picked, assistantOnly, lastN: Number(lastN) || undefined }) });
      setBundle(r.markdown);
      let copied = false; try { await navigator.clipboard.writeText(r.markdown); copied = true; } catch { /* webview may block clipboard */ }
      setInfo(`${r.chars.toLocaleString()} characters${r.truncated ? " (truncated)" : ""}. ${copied ? "Copied — paste it into the other agent's chat." : "Select the text below and copy it."}`);
    } catch (e) { setInfo(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : p.length < 10 ? [...p, id] : p);

  return <section className="panel" id="chats">
    <div className="panel-head"><div><h2>Chat hub</h2><p>Read other agents' saved conversations (Claude Code, Codex, Cline, Roo Code, Kilo Code, Antigravity plans) and copy them as one block for another agent. Read-only, local, secrets redacted.</p></div><span className="pill">read-only</span></div>
    <div className="inline-form">
      <input placeholder="Search title or project path…" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === "Enter" && load()}/>
      <select value={source} onChange={e => setSource(e.target.value)} style={{ maxWidth: 170, marginTop: 0 }}><option value="">All sources</option>{Object.entries(LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <button className="primary" disabled={busy} onClick={load}><MessagesSquare size={15}/> {status ? "Refresh" : "Scan"}</button>
    </div>
    {status && !status.enabled && <div className="notice warn">Chat hub is off because transcripts can contain secrets. To enable it, add <code>HACC_CHAT_HUB=on</code> to <code>.env</code> and restart HACC.</div>}
    {status?.enabled && sessions.length === 0 && !busy && <div className="empty">No conversations found. Looked in: {status.roots.filter(r => r.exists).map(r => LABEL[r.source] + (r.origin ? ` (${r.origin})` : "")).join(", ") || "no known folder exists on this machine"}.</div>}
    {sessions.map(s => <label key={s.id} className="task-row" style={{ cursor: "pointer" }}>
      <span><b>{s.title}</b><small>{LABEL[s.source] ?? s.source}{s.origin ? ` · ${s.origin}` : ""} · {new Date(s.updatedAt).toLocaleString()}{s.messageCount != null ? ` · ${s.messageCount} msgs` : ""}{s.cwd ? ` · ${s.cwd}` : ""}</small>{s.note && <small>{s.note}</small>}</span>
      <input type="checkbox" style={{ width: "auto", margin: 0 }} checked={picked.includes(s.id)} onChange={() => toggle(s.id)}/>
    </label>)}
    {sessions.length > 0 && <div className="add-project-row">
      <label className="ctx-check"><input type="checkbox" checked={assistantOnly} onChange={e => setAssistantOnly(e.target.checked)}/> Answers only (skip my own prompts)</label>
      <input className="path-input" style={{ maxWidth: 150 }} placeholder="last N messages" value={lastN} onChange={e => setLastN(e.target.value.replace(/\D/g, ""))}/>
      <button className="primary" disabled={busy || picked.length === 0} onClick={makeBundle}>Copy {picked.length || ""} selected as context</button>
    </div>}
    {info && <small className="proj-hint">{info}</small>}
    {bundle && <><textarea readOnly rows={10} value={bundle} onFocus={e => e.currentTarget.select()}/><div className="inline-form"><button className="ghost" onClick={() => setExporting(true)}>Export .md</button></div></>}
    {exporting && <ExportModal call={call} title="Chat hub context" onClose={() => setExporting(false)} load={async () => [{ name: `Chat context ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-")}.md`, markdown: bundle }]}/>}
  </section>;
}
