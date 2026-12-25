import { useEffect, useRef, useState } from "react";
import { SkillsPicker } from "./Skills";
import { ExportModal } from "./Export";
import { Play, X, CheckCircle2, CircleAlert, Loader2, Copy } from "lucide-react";

type Call = <T>(url: string, init?: RequestInit) => Promise<T>;
interface Blocker { code: string; title: string; how: string[]; copy?: string }
interface Assessment {
  taskId: string; stage: string; step: number; steps: string[]; title: string; detail?: string; auto: boolean; working: boolean; blockers: Blocker[]; error?: string;
  plan?: { text: string; files: string[]; rejected: string[] }; execution?: { id: string; status: string; worktreePath: string | null; target?: string };
  manual?: { worktreePath: string; workOrder: string };
  diff?: { files: string[]; text: string; hash: string; review?: { provider: string; verdict: string; text: string } };
  dispatches?: Array<{ target: string; status: string; error?: string | null }>; projects?: Array<{ id: string; name: string }>; presetTarget?: string; skipPlan?: boolean; parent?: { id: string; title: string };
}
type P = { id: string; name: string }; type T = { id: string; title: string };

export function RunCard({ call, projects, tasks, onOpen, onAddProject }: { call: Call; projects: P[]; tasks: T[]; onOpen: (id: string) => void; onAddProject: () => void }) {
  const [text, setText] = useState(""); const [projectId, setProjectId] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [resume, setResume] = useState("");
  useEffect(() => { if (!projectId && projects[0]) setProjectId(projects[0].id); }, [projects]);
  async function go() {
    setBusy(true); setErr("");
    try {
      const title = text.trim().split(/\r?\n/)[0]!.slice(0, 70);
      const x = await call<{ id: string }>("/tasks", { method: "POST", body: JSON.stringify({ title, request: text.trim(), projectId: projectId || undefined }) });
      setText(""); onOpen(x.id);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return <section className="panel run-card" id="run">
    <div className="panel-head"><div><h2>Run a task</h2><p>Describe what you want. HACC plans it, picks an agent, runs it in an isolated copy, has a second model review it, and only asks you at the key decisions. Nothing reaches your project without your approval.</p></div></div>
    <textarea rows={4} value={text} onChange={e => setText(e.target.value)} placeholder={"e.g. Add input validation to the login form and show errors under each field.\nOr just a question: explain how the Overview menu loads its data."}/>
    <div className="inline-form run-row">
      <select value={projectId} onChange={e => setProjectId(e.target.value)} style={{ marginTop: 0, maxWidth: 280 }}>
        <option value="">(no project: question only)</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <button className="ghost" type="button" onClick={onAddProject}>+ Add project…</button>
      <button className="primary run-go" disabled={busy || text.trim().length < 5} onClick={() => void go()}><Play size={15}/> Run</button>
    </div>
    {err && <small className="proj-hint" style={{ color: "#b74b4b" }}>{err}</small>}
    {tasks.length > 0 && <div className="inline-form"><small style={{ whiteSpace: "nowrap" }}>Continue an earlier task:</small>
      <select value={resume} onChange={e => setResume(e.target.value)} style={{ marginTop: 0 }}><option value="">Choose…</option>{tasks.slice(0, 20).map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
      <button className="ghost" disabled={!resume} onClick={() => onOpen(resume)}>Open</button></div>}
  </section>;
}

const AGENTS = [["auto", "Choose for me"], ["claude-code", "Claude Code (CLI)"], ["codex", "Codex (CLI)"], ["other", "My IDE agent (Cline, Roo Code, Antigravity…)"]];

export function RunModal({ call, taskId, onClose, onChanged }: { call: Call; taskId: string; onClose: () => void; onChanged: () => void }) {
  const [a, setA] = useState<Assessment | null>(null); const [err, setErr] = useState(""); const [acting, setActing] = useState(false);
  const [sel, setSel] = useState<string[]>([]); const [extra, setExtra] = useState(""); const [agent, setAgent] = useState("auto"); const [instr, setInstr] = useState(""); const [projectId, setProjectId] = useState("");
  const lastStage = useRef("");
  const [exporting, setExporting] = useState(false);

  const load = () => call<Assessment>(`/tasks/${taskId}/autopilot`).then(setA).catch(e => setErr(e instanceof Error ? e.message : String(e)));
  useEffect(() => { void load(); const h = setInterval(() => void load(), 2000); return () => clearInterval(h); }, [taskId]);
  useEffect(() => { if (a && a.stage !== lastStage.current) { lastStage.current = a.stage; setSel(a.plan?.files ?? []); setExtra(""); setErr(""); if (a.presetTarget) setAgent(a.presetTarget); onChanged(); } }, [a?.stage]);
  async function act(body: Record<string, unknown>) {
    setActing(true); setErr("");
    try { setA(await call<Assessment>(`/tasks/${taskId}/autopilot`, { method: "POST", body: JSON.stringify(body) })); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setActing(false); }
  }
  useEffect(() => { if (a?.auto && !acting) void act({ action: "advance" }); }, [a?.auto, a?.stage]);
  const copy = (s: string) => { void navigator.clipboard?.writeText(s).catch(() => undefined); };
  const chosenFiles = () => [...sel, ...extra.split(/\r?\n/).map(x => x.trim()).filter(Boolean)];
  if (!a) return <Backdrop onClose={onClose}><div className="modal-body"><Loader2 className="spin"/> Loading… {err && <small>{err}</small>}</div></Backdrop>;
  const st = a.stage;
  const filesEditor = <div>
    {a.plan?.files.map(f => <label key={f} className="ctx-check"><input type="checkbox" checked={sel.includes(f)} onChange={e => setSel(s => e.target.checked ? [...s, f] : s.filter(x => x !== f))}/> <code>{f}</code></label>)}
    <textarea rows={3} value={extra} onChange={e => setExtra(e.target.value)} placeholder={"Add more files, one relative path per line\nsrc/example.ts"}/>
    {!!a.plan?.rejected.length && <small>Ignored for safety: {a.plan.rejected.join(", ")}</small>}
  </div>;
  const instrBox = <div><b style={{ fontSize: 12 }}>Anything to add for the agent? (optional)</b>
    <textarea rows={3} value={instr} onChange={e => setInstr(e.target.value)} placeholder={"e.g. Don’t touch the tests. Keep the existing function names. Use async/await.\nThese are added to the agent’s work order and take priority over the plan; the file list above still limits what it can change."}/></div>;
  const agentPick = <label className="ctx-check" style={{ marginTop: 8 }}>Who does the work?
    <select value={agent} onChange={e => setAgent(e.target.value)} style={{ marginTop: 0, maxWidth: 330 }}>{AGENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>;

  return <Backdrop onClose={onClose}>
    <div className="modal-head"><div><b>{a.title}</b>{a.detail && <small>{a.detail}</small>}</div><span style={{ display: "flex", gap: 6 }}><button className="ghost" onClick={() => setExporting(true)}>Export .md</button><button className="ghost" onClick={onClose} aria-label="Close"><X size={15}/></button></span></div>
    <ol className="stepper">{a.steps.map((s, i) => <li key={s} className={i < a.step ? "done" : i === a.step ? "now" : ""}>{s}</li>)}</ol>
    <div className="modal-body">
      <SkillsPicker call={call} taskId={taskId}/>
      {a.parent && <small>Follow-up to: <b>{a.parent.title}</b></small>}
      {a.working && <div className="notice"><Loader2 size={16} className="spin"/><span>Working… this page updates by itself.</span></div>}
      {a.blockers.map(b => <div key={b.code} className="notice warn" style={{ display: "block" }}><b>{b.title}</b><ol>{b.how.map((h, i) => <li key={i}>{h}</li>)}</ol>
        {b.copy && <button className="ghost" onClick={() => copy(b.copy!)}><Copy size={13}/> Copy <code>{b.copy}</code></button>}</div>)}
      {(a.error || err) && <div className="notice warn"><CircleAlert size={16}/><span>{a.error ?? err}{a.error && err ? ` · ${err}` : ""}</span></div>}

      {st === "need-project" && <><select value={projectId} onChange={e => setProjectId(e.target.value)}><option value="">Choose a project…</option>{a.projects?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <div className="modal-actions"><button className="primary" disabled={!projectId || acting} onClick={() => void act({ action: "set-project", projectId })}>Use this project</button></div>
        {!a.projects?.length && <small>No project registered yet: close this window and use “+ Add project…”.</small>}</>}

      {st === "no-provider" && <><b style={{ fontSize: 12 }}>Or skip the AI plan and list the files yourself</b>{filesEditor}{agentPick}{instrBox}
        <div className="modal-actions"><button className="primary" disabled={acting || !chosenFiles().length} onClick={() => void act({ action: "approve-plan", files: chosenFiles(), target: agent, extra: instr })}>Approve these files and continue</button></div></>}

      {st === "need-files" && <><details open><summary>The plan</summary><pre className="diff-view">{a.plan?.text}</pre></details>{filesEditor}{agentPick}{instrBox}
        <div className="modal-actions">{!a.skipPlan && <button className="ghost" disabled={acting} onClick={() => void act({ action: "replan" })}>Plan again</button>}
          <button className="primary" disabled={acting || !chosenFiles().length} onClick={() => void act({ action: "approve-plan", files: chosenFiles(), target: agent, extra: instr })}>Approve these files</button></div></>}

      {st === "approve-plan" && <><details open><summary>The plan</summary><pre className="diff-view">{a.plan?.text}</pre></details>
        {a.plan?.files.length || extra ? <><b style={{ fontSize: 12 }}>Files the agent may change (untick to remove)</b>{filesEditor}{agentPick}
          {instrBox}<small>Nothing in your project changes yet. The agent works in an isolated copy and anything outside this list is rejected.</small></>
          : <small>This plan needs no code change. Approving just records it.</small>}
        <div className="modal-actions">{!a.skipPlan && <button className="ghost" disabled={acting} onClick={() => void act({ action: "replan" })}>Plan again</button>}
          <button className="primary" disabled={acting} onClick={() => void act({ action: "approve-plan", files: chosenFiles(), target: agent, extra: instr })}><CheckCircle2 size={14}/> {sel.length || extra ? "Approve plan & start" : "Approve"}</button></div></>}

      {st === "plan-failed" && <div className="modal-actions"><button className="primary" onClick={() => void act({ action: "replan" })}>Try again</button></div>}
      {st === "error" && <div className="modal-actions"><button className="primary" onClick={() => void act({ action: "retry" })}>Try again</button><button className="ghost" onClick={() => void act({ action: "restart" })}>Start over</button></div>}

      {st === "manual-edit" && a.manual && <><ol className="how"><li>Open this folder in your IDE: <code>{a.manual.worktreePath}</code> <button className="ghost" onClick={() => copy(a.manual!.worktreePath)}><Copy size={12}/></button></li>
        <li>Paste the work order below into your agent’s chat (Cline, Roo Code, Antigravity…) and let it edit.</li><li>Come back and press the button. HACC reads the changes from that folder.</li></ol>
        <textarea readOnly rows={8} value={a.manual.workOrder} onFocus={e => e.currentTarget.select()}/>
        <div className="modal-actions"><button className="ghost" onClick={() => copy(a.manual!.workOrder)}><Copy size={13}/> Copy work order</button><button className="primary" disabled={acting} onClick={() => void act({ action: "manual-done" })}>I’m done: capture the changes</button></div></>}

      {(st === "agent-failed" || st === "capture-failed") && <div className="modal-actions">
        {st === "capture-failed" && <button className="ghost" disabled={acting} onClick={() => void act({ action: "manual-done" })}>Capture what is there</button>}
        <button className="primary" disabled={acting} onClick={() => void act({ action: "restart" })}>Start over (re-approve plan)</button></div>}

      {(st === "approve-diff" || st === "apply" || st === "apply-disabled") && a.diff && <>
        {a.diff.review && <div className={`notice ${a.diff.review.verdict === "approve" ? "" : "warn"}`} style={{ display: "block" }}><b>Second-model review ({a.diff.review.provider}): {a.diff.review.verdict.toUpperCase()}</b><pre className="diff-view" style={{ maxHeight: 140 }}>{a.diff.review.text}</pre></div>}
        {!a.diff.review && <small>No second-model review (none connected, or it was skipped).</small>}
        <small>Files changed: {a.diff.files.join(", ") || "(see diff)"}</small>
        <pre className="diff-view">{a.diff.text}</pre></>}
      {st === "approve-diff" && <div className="modal-actions"><button className="ghost" disabled={acting} onClick={() => void act({ action: "reject-diff" })}>Reject</button>
        <button className="primary" disabled={acting} onClick={() => void act({ action: "approve-diff" })}><CheckCircle2 size={14}/> Approve this result</button><small>Approving does not touch your project yet; merging is the next step.</small></div>}
      {st === "apply" && <div className="modal-actions"><button className="primary" disabled={acting} onClick={() => void act({ action: "apply", confirmDiffHash: a.diff!.hash })}>Merge into my project</button><small>Fast-forward only, and only this exact reviewed diff.</small></div>}
      {st === "diff-rejected" && <div className="modal-actions"><button className="primary" onClick={() => void act({ action: "restart" })}>Start over (re-approve plan)</button></div>}
      {(st === "done" || st === "analysis-done") && <div className="modal-actions"><button className="primary" onClick={onClose}>Close</button></div>}
      {!!a.dispatches?.length && <details><summary>Activity</summary>{a.dispatches.map((d, i) => <small key={i} style={{ display: "block" }}>{d.target}: {d.status}{d.error ? ` · ${d.error}` : ""}</small>)}</details>}
    </div>
  {exporting && <ExportModal call={call} title="This whole task (request, results, approvals, executions)" offerDiff onClose={() => setExporting(false)} load={async d => { const r = await call<{ markdown: string; suggestedName: string }>(`/tasks/${taskId}/export${d ? "?diff=1" : ""}`); return [{ name: r.suggestedName, markdown: r.markdown }]; }}/>}</Backdrop>;
}

function Backdrop({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><div className="modal" role="dialog" aria-modal="true">{children}</div></div>;
}
