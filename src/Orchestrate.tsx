import { useEffect, useState } from "react";
import { Bot, ShieldCheck } from "lucide-react";

type Call = <T>(url: string, init?: RequestInit) => Promise<T>;
type Target = { id: string; label: string; kind: "cli" | "manual" };
type Dispatch = { id: string; target: string; mode: string; status: string; output?: string | null; error?: string | null; started_at: string };
type Review = { id: string; diff_hash: string; provider_id: string; verdict: string; text: string; created_at: string };
type Transcripts = { enabled: boolean; sessions: Array<{ id: string; source: string; title: string }> };
export interface ExecLite { id: string; status: string; diff_hash: string | null; worktree_path: string | null }
export interface ProviderLite { id: string; available: boolean }

export function Orchestrate({ call, exec, providers, onChanged }: { call: Call; exec: ExecLite; providers: ProviderLite[]; onChanged: () => void }) {
  const [targets, setTargets] = useState<Target[]>([]); const [allowCli, setAllowCli] = useState(false); const [requireReview, setRequireReview] = useState(false);
  const [target, setTarget] = useState("claude-code");
  const [dispatches, setDispatches] = useState<Dispatch[]>([]); const [reviews, setReviews] = useState<Review[]>([]);
  const [manual, setManual] = useState<{ worktreePath: string; workOrder: string } | null>(null);
  const [reviewer, setReviewer] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const [tr, setTr] = useState<Transcripts | null>(null);

  useEffect(() => { void call<{ allowCli: boolean; requireReview: boolean; targets: Target[] }>("/executions/targets").then(r => { setTargets(r.targets); setAllowCli(r.allowCli); setRequireReview(r.requireReview); }).catch(() => undefined); }, []);
  const refresh = () => {
    void call<Dispatch[]>(`/executions/${exec.id}/dispatches`).then(setDispatches).catch(() => undefined);
    void call<Review[]>(`/executions/${exec.id}/reviews`).then(setReviews).catch(() => undefined);
  };
  useEffect(() => { setManual(null); setMsg(""); refresh(); }, [exec.id, exec.status]);
  const running = dispatches.some(d => d.status === "running");
  useEffect(() => { if (!running) return; const t = setInterval(refresh, 3000); return () => clearInterval(t); }, [running, exec.id]);

  const t = targets.find(x => x.id === target);
  async function assign() {
    setBusy(true); setMsg(""); setManual(null);
    try {
      const r = await call<{ mode: string; worktreePath: string; workOrder?: string; next?: string }>(`/executions/${exec.id}/dispatch`, { method: "POST", body: JSON.stringify({ target }) });
      if (r.mode === "manual") { setManual({ worktreePath: r.worktreePath, workOrder: r.workOrder ?? "" }); setMsg(r.next ?? ""); } else setMsg("Agent started in the worktree. When it finishes, press Capture diff.");
      refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function review() {
    setBusy(true); setMsg("");
    try { const r = await call<{ verdict: string; warning?: string }>(`/executions/${exec.id}/review`, { method: "POST", body: JSON.stringify({ providerId: reviewer }) }); setMsg(`Review: ${r.verdict.toUpperCase()}.${r.warning ? " " + r.warning : ""}`); refresh(); onChanged(); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function loadTranscripts() { try { setTr(await call<Transcripts>(`/executions/${exec.id}/transcripts`)); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } }

  const prepared = exec.status === "prepared", captured = exec.status === "captured";
  const current = reviews.filter(r => r.diff_hash === exec.diff_hash);
  return <div className="ctx-box" style={{ marginTop: 12 }}>
    <b style={{ fontSize: 12 }}><Bot size={14}/> Assign work</b>
    {prepared && <>
      <div className="inline-form"><select value={target} onChange={e => setTarget(e.target.value)} style={{ marginTop: 0 }}>{targets.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        <button className="primary" disabled={busy || running || (t?.kind === "cli" && !allowCli)} onClick={assign}>{t?.kind === "cli" ? "Run agent" : "Prepare work order"}</button></div>
      {t?.kind === "cli" && !allowCli && <small>CLI agents are off. Set HACC_ALLOW_CLI=true in .env and restart.</small>}
    </>}
    {manual && <>
      <small>Open this folder in your IDE: <code>{manual.worktreePath}</code></small>
      <textarea readOnly rows={8} value={manual.workOrder} onFocus={e => e.currentTarget.select()}/>
    </>}
    {dispatches.slice(0, 3).map(d => <small key={d.id} style={{ display: "block", marginTop: 6 }}>{d.target} · {d.status}{d.error ? ` · ${d.error}` : ""}{d.output ? ` — ${d.output.replace(/\s+/g, " ").slice(-160)}` : ""}</small>)}
    {(prepared || captured) && <div><button className="ghost" style={{ marginTop: 8 }} onClick={loadTranscripts}>Show what the agent said (Chat hub)</button>
      {tr && (!tr.enabled ? <small>Chat hub is off (HACC_CHAT_HUB=on).</small> : tr.sessions.length ? tr.sessions.map(s => <small key={s.id} style={{ display: "block" }}>{s.source}: {s.title}</small>) : <small>No session found for this worktree yet (Claude Code/Codex only; Cline/Roo don't record the folder).</small>)}</div>}
    {captured && <>
      <b style={{ fontSize: 12, display: "block", marginTop: 12 }}><ShieldCheck size={14}/> Cross-review{requireReview ? " (required before approval)" : ""}</b>
      <div className="inline-form"><select value={reviewer} onChange={e => setReviewer(e.target.value)} style={{ marginTop: 0 }}><option value="">Reviewer provider…</option>{providers.filter(p => p.available).map(p => <option key={p.id} value={p.id}>{p.id}</option>)}</select>
        <button className="primary" disabled={busy || !reviewer} onClick={review}>Review this diff</button></div>
      <small>Pick a provider from a different vendor than the agent that wrote the change. The diff is sent to that provider (secrets are masked first).</small>
      {current.map(r => <details key={r.id} open style={{ marginTop: 6 }}><summary><b>{r.verdict.toUpperCase()}</b> · {r.provider_id}</summary><pre className="diff-view">{r.text}</pre></details>)}
      {!current.length && <small style={{ display: "block", marginTop: 6 }}>No review yet for this exact diff.</small>}
    </>}
    {msg && <small className="proj-hint">{msg}</small>}
  </div>;
}
