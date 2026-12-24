import { useEffect, useState } from "react";
import { Bot, ShieldCheck } from "lucide-react";

type Call = <T>(url: string, init?: RequestInit) => Promise<T>;
type Target = { id: string; label: string; kind: "cli" | "manual" };
type Dispatch = { id: string; target: string; mode: string; status: string; output?: string | null; error?: string | null; started_at: string };
type Review = { id: string; diff_hash: string; provider_id: string; verdict: string; text: string; created_at: string };
type Transcripts = { enabled: boolean; sessions: Array<{ id: string; source: string; title: string }> };
export interface ExecLite { id: string; status: string; diff_hash: string | null; worktree_path: string | null; scope_json?: string }
export interface ProviderLite { id: string; available: boolean }

export function Orchestrate({ call, exec, providers, onChanged }: { call: Call; exec: ExecLite; providers: ProviderLite[]; onChanged: () => void }) {
  const [targets, setTargets] = useState<Target[]>([]); const [allowCli, setAllowCli] = useState(false); const [requireReview, setRequireReview] = useState(false);
  const [target, setTarget] = useState("claude-code");
  const [chain, setChain] = useState(""); const [fixWith, setFixWith] = useState(""); const [split, setSplit] = useState<Record<string, string>>({}); const [reviseWith, setReviseWith] = useState("codex"); const [autoCapture, setAutoCapture] = useState(true); const [autoReview, setAutoReview] = useState("");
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
      const r = await call<{ mode: string; worktreePath: string; workOrder?: string; next?: string }>(`/executions/${exec.id}/dispatch`, { method: "POST", body: JSON.stringify({ target, chain: t?.kind === "cli" && chain ? [chain] : undefined, autoCapture, reviewProvider: autoReview || undefined, fixWith: autoReview && fixWith ? fixWith : undefined }) });
      if (r.mode === "manual") { setManual({ worktreePath: r.worktreePath, workOrder: r.workOrder ?? "" }); setMsg(r.next ?? ""); } else setMsg(autoCapture ? "Agent(s) queued. The diff is captured automatically when they finish; nothing is approved or merged for you." : "Agent(s) queued. When they finish, press Capture diff.");
      refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  const scopeFiles: string[] = (() => { try { return (JSON.parse(exec.scope_json ?? "{}") as { files?: string[] }).files ?? []; } catch { return []; } })();
  async function runSplit() {
    const by: Record<string, string[]> = {};
    for (const [file, tgt] of Object.entries(split)) if (tgt) (by[tgt] ??= []).push(file);
    const assignments = Object.entries(by).map(([target, files]) => ({ target, files }));
    setBusy(true); setMsg("");
    try { await call(`/executions/${exec.id}/split`, { method: "POST", body: JSON.stringify({ assignments, autoCapture, reviewProvider: autoReview || undefined, fixWith: autoReview && fixWith ? fixWith : undefined }) }); setMsg("Agents started at the same time, each in its own copy. Their results are merged and the diff captured when all are done."); refresh(); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function revise() {
    setBusy(true); setMsg("");
    try { await call(`/executions/${exec.id}/revise`, { method: "POST", body: JSON.stringify({ target: reviseWith, reviewProvider: reviewer || undefined }) }); setMsg(`${reviseWith} is fixing the reviewer's findings. The current diff approval is voided; a new diff will be captured${reviewer ? " and reviewed again" : ""}.`); refresh(); onChanged(); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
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
      {t?.kind === "cli" && <div className="inline-form" style={{ flexWrap: "wrap" }}>
        <select value={chain} onChange={e => setChain(e.target.value)} style={{ marginTop: 0, maxWidth: 230 }}><option value="">No second agent</option>{targets.filter(x => x.kind === "cli" && x.id !== target).map(x => <option key={x.id} value={x.id}>then hand over to {x.id}</option>)}</select>
        <select value={autoReview} onChange={e => setAutoReview(e.target.value)} style={{ marginTop: 0, maxWidth: 230 }}><option value="">No automatic review</option>{providers.filter(p => p.available).map(p => <option key={p.id} value={p.id}>auto-review with {p.id}</option>)}</select>
        {autoReview && <select value={fixWith} onChange={e => setFixWith(e.target.value)} style={{ marginTop: 0, maxWidth: 260 }}><option value="">If it asks for changes: ask me</option>{targets.filter(x => x.kind === "cli").map(x => <option key={x.id} value={x.id}>…let {x.id} fix it automatically</option>)}</select>}
        <label className="ctx-check"><input type="checkbox" checked={autoCapture} onChange={e => setAutoCapture(e.target.checked)}/> Capture diff when done</label></div>}
      {allowCli && scopeFiles.length > 1 && <details style={{ marginTop: 6 }}><summary>Or: several agents at the same time, each on different files</summary>
        {scopeFiles.map(f => <div key={f} className="inline-form"><code style={{ flex: 1 }}>{f}</code><select value={split[f] ?? ""} onChange={e => setSplit(p => ({ ...p, [f]: e.target.value }))} style={{ marginTop: 0, maxWidth: 200 }}><option value="">(nobody)</option>{targets.filter(x => x.kind === "cli").map(x => <option key={x.id} value={x.id}>{x.id}</option>)}</select></div>)}
        <button className="primary" disabled={busy || running || new Set(Object.values(split).filter(Boolean)).size < 2} onClick={runSplit}>Run them in parallel</button>
        <small style={{ display: "block" }}>Each agent works in its own scratch copy and may only change its own files; otherwise the merge is refused. Uses the capture/review options above.</small></details>}
      {t?.kind === "cli" && !allowCli && <small>CLI agents are off. Set HACC_ALLOW_CLI=true in .env and restart.</small>}
    </>}
    {manual && <>
      <small>Open this folder in your IDE: <code>{manual.worktreePath}</code></small>
      <textarea readOnly rows={8} value={manual.workOrder} onFocus={e => e.currentTarget.select()}/>
    </>}
    {dispatches.slice(0, 6).map(d => <small key={d.id} style={{ display: "block", marginTop: 6 }}>{d.target} · {d.status}{d.error ? ` · ${d.error}` : ""}{d.output ? ` — ${d.output.replace(/\s+/g, " ").slice(-160)}` : ""}</small>)}
    {(prepared || captured) && <div><button className="ghost" style={{ marginTop: 8 }} onClick={loadTranscripts}>Show what the agent said (Chat hub)</button>
      {tr && (!tr.enabled ? <small>Chat hub is off (HACC_CHAT_HUB=on).</small> : tr.sessions.length ? tr.sessions.map(s => <small key={s.id} style={{ display: "block" }}>{s.source}: {s.title}</small>) : <small>No session found for this worktree yet (Claude Code/Codex only; Cline/Roo don't record the folder).</small>)}</div>}
    {captured && <>
      <b style={{ fontSize: 12, display: "block", marginTop: 12 }}><ShieldCheck size={14}/> Cross-review{requireReview ? " (required before approval)" : ""}</b>
      <div className="inline-form"><select value={reviewer} onChange={e => setReviewer(e.target.value)} style={{ marginTop: 0 }}><option value="">Reviewer provider…</option>{providers.filter(p => p.available).map(p => <option key={p.id} value={p.id}>{p.id}</option>)}</select>
        <button className="primary" disabled={busy || !reviewer} onClick={review}>Review this diff</button></div>
      <small>Pick a provider from a different vendor than the agent that wrote the change. The diff is sent to that provider (secrets are masked first).</small>
      {current.map(r => <details key={r.id} open style={{ marginTop: 6 }}><summary><b>{r.verdict.toUpperCase()}</b> · {r.provider_id}</summary><pre className="diff-view">{r.text}</pre></details>)}
      {!current.length && <small style={{ display: "block", marginTop: 6 }}>No review yet for this exact diff.</small>}
      {allowCli && current[0] && (current[0].verdict === "changes" || current[0].verdict === "block") && <div className="inline-form">
        <select value={reviseWith} onChange={e => setReviseWith(e.target.value)} style={{ marginTop: 0 }}>{targets.filter(x => x.kind === "cli").map(x => <option key={x.id} value={x.id}>{x.id}</option>)}</select>
        <button className="primary" disabled={busy || running} onClick={revise}>Let this agent fix the review findings</button>
        <small>Voids the current diff approval. If a reviewer is selected above it reviews the new diff and repeats, up to the round limit.</small></div>}
    </>}
    {msg && <small className="proj-hint">{msg}</small>}
  </div>;
}

/** Same approved plan, several agents, one worktree each. Compare the candidate diffs, merge at most one. */
export function FanOut({ call, approvals, providers, onDone }: { call: Call; approvals: Array<{ id: string; label: string }>; providers: ProviderLite[]; onDone: () => void }) {
  const [targets, setTargets] = useState<Target[]>([]); const [allowCli, setAllowCli] = useState(false);
  const [approvalId, setApprovalId] = useState(""); const [picked, setPicked] = useState<string[]>([]); const [review, setReview] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { void call<{ allowCli: boolean; targets: Target[] }>("/executions/targets").then(r => { setTargets(r.targets); setAllowCli(r.allowCli); }).catch(() => undefined); }, []);
  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : p.length < 4 ? [...p, id] : p);
  async function go() {
    setBusy(true); setMsg("");
    try {
      const r = await call<{ executions: Array<{ executionId?: string; target: string; error?: string; mode?: string }> }>("/executions/fanout", { method: "POST", body: JSON.stringify({ approvalId, targets: picked, reviewProvider: review || undefined }) });
      setMsg(r.executions.map(e => `${e.target}: ${e.error ?? (e.mode === "manual" ? "work order ready (open it from the execution)" : "queued")}`).join(" · ")); onDone();
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return <div className="ctx-box">
    <b style={{ fontSize: 12 }}><Bot size={14}/> Run several agents in parallel on one approved plan</b>
    <select value={approvalId} onChange={e => setApprovalId(e.target.value)}><option value="">Select an approved plan…</option>{approvals.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
    <div className="add-project-row">{targets.map(x => <label key={x.id} className="ctx-check"><input type="checkbox" checked={picked.includes(x.id)} disabled={x.kind === "cli" && !allowCli} onChange={() => toggle(x.id)}/> {x.label}</label>)}</div>
    <div className="inline-form"><select value={review} onChange={e => setReview(e.target.value)} style={{ marginTop: 0 }}><option value="">No automatic review</option>{providers.filter(p => p.available).map(p => <option key={p.id} value={p.id}>auto-review with {p.id}</option>)}</select>
      <button className="primary" disabled={busy || !approvalId || !picked.length} onClick={go}>Start {picked.length || ""} in parallel</button></div>
    <small className="proj-hint">Each agent gets its own worktree. Only one candidate can be merged; once it is applied the others are refused. {!allowCli && "CLI agents are off (HACC_ALLOW_CLI=true to enable)."}</small>
    {msg && <small className="proj-hint">{msg}</small>}
  </div>;
}
