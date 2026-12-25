import { useEffect, useState } from "react";
import { ChatHub } from "./ChatHub";
import { Orchestrate, FanOut } from "./Orchestrate";
import { RunCard, RunModal } from "./Cockpit";
import { HandoffModal } from "./Handoff";
import { SkillsPicker } from "./Skills";
import { ExportModal, type ExportFile } from "./Export";
import { Activity, Bot, CheckCircle2, CircleAlert, Command, FolderGit2, LockKeyhole, MessagesSquare, Plus, RefreshCw, ShieldCheck, TerminalSquare } from "lucide-react";

const API = "http://127.0.0.1:4317/api";
type Agent = { id: string; name: string; description: string; defaultProvider: string };
type Provider = { id: string; kind: string; available: boolean };
type Task = { id: string; title: string; request: string; status: string; created_at: string; project_id?: string | null };
type Project = { id: string; name: string; root_path: string };
type Run = { id: string; agent_id: string; provider_id: string; status: string; output?: string; error?: string };
type Approval = { id: string; task_id: string; status: string; decided_at?: string | null };
type Execution = { id: string; task_id: string; project_id: string; group_id?: string | null; status: string; base_commit: string; tip_commit: string | null; diff_hash: string | null; created_at: string; updated_at: string; expires_at: string };
type ExecutionDetail = Execution & { diff_text: string | null; diff_approval_id: string | null; worktree_path: string | null; scope_json?: string };
type MaestroSession = { session_ref: string; status: string; source_mtime: string; captured_at: string; preview: string };

let sessionToken = "";

// Webview transport: when running inside the Antigravity webview the extension
// host proxies API calls (it holds the token and enforces the allowlist).
type VsCodeApi = { postMessage(msg: unknown): void };
const vscodeApi: VsCodeApi | undefined =
  typeof window !== "undefined"
    ? (window as unknown as { acquireVsCodeApi?: () => VsCodeApi }).acquireVsCodeApi?.()
    : undefined;
const pending = new Map<number, (v: { status: number; body: string }) => void>();
let seq = 0;
if (vscodeApi) window.addEventListener("message", e => {
  const d = e.data as { id?: number; status?: number; body?: string };
  if (typeof d.id === "number" && pending.has(d.id)) pending.get(d.id)!({ status: d.status ?? 0, body: d.body ?? "" });
});

async function ensureToken(): Promise<string> {
  if (sessionToken) return sessionToken;
  const r = await fetch(`${API}/session`);
  if (!r.ok) throw new Error(`HTTP ${r.status} fetching session token`);
  const data = await r.json() as { token: string };
  sessionToken = data.token;
  return sessionToken;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  if (vscodeApi) {
    const id = ++seq;
    const res = await new Promise<{ status: number; body: string }>(resolve => {
      pending.set(id, resolve);
      vscodeApi.postMessage({ id, type: "api", method, path: `/api${url}`, body: init?.body as string | undefined });
    });
    const data = JSON.parse(res.body);
    if (res.status >= 400) throw new Error(data.error ?? `HTTP ${res.status}`);
    return data as T;
  }
  const token = await ensureToken();
  const r = await fetch(`${API}${url}`, { ...init, headers: { "Content-Type": "application/json", "X-HACC-Token": token, ...(init?.headers ?? {}) } });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
  return data as T;
}

export default function App() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [selected, setSelected] = useState("");
  const [title, setTitle] = useState("");
  const [request, setRequest] = useState("");
  const [message, setMessage] = useState("Connecting to local HACC service…");
  const [busy, setBusy] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState("");
  const [useContext, setUseContext] = useState(true);
  const [preview, setPreview] = useState<{ included: string[]; autoPicked: string[]; skipped: Array<{ path: string; reason: string }>; bytes: number } | null>(null);
  const [autoPick, setAutoPick] = useState(true);
  const [agentic, setAgentic] = useState(false);
  const [ctxFiles, setCtxFiles] = useState("");
  const [projPathInput, setProjPathInput] = useState("");
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [executions, setExecutions] = useState<Execution[]>([]);
  const [cockpitTask, setCockpitTask] = useState<string>("");
  const [handoffRun, setHandoffRun] = useState<Run | null>(null);
  const [exportReq, setExportReq] = useState<{ title: string; load: (diff: boolean) => Promise<ExportFile[]>; offerDiff?: boolean } | null>(null);
  const exportMd = (path: string) => async (diff = false): Promise<ExportFile[]> => { const r = await call<{ markdown: string; suggestedName: string }>(`${path}${diff ? (path.includes("?") ? "&" : "?") + "diff=1" : ""}`); return [{ name: r.suggestedName, markdown: r.markdown }]; };
  const [executorLevel, setExecutorLevel] = useState<string>("off");
  const [selectedExecId, setSelectedExecId] = useState("");
  const [selectedExec, setSelectedExec] = useState<ExecutionDetail | null>(null);
  const [prepareApprovalId, setPrepareApprovalId] = useState("");
  const [maestroSessions, setMaestroSessions] = useState<MaestroSession[]>([]);
  const [maestroOn, setMaestroOn] = useState(false);

  async function refresh() {
    try {
      const [a, p, t] = await Promise.all([
        call<Agent[]>("/agents"), call<Provider[]>("/providers"), call<Task[]>("/tasks")
      ]);
      setAgents(a); setProviders(p); setTasks(t);
      setSelected(old => old || t[0]?.id || "");
      setMessage("Local backend connected");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Backend unavailable"); }
    void call<{ executor?: string; maestro?: boolean }>("/health")
      .then(h => { setExecutorLevel(h.executor ?? "off"); setMaestroOn(Boolean(h.maestro)); })
      .catch(() => setExecutorLevel("off"));
    void call<Project[]>("/projects").then(setProjects).catch(() => setProjects([]));
    void call<Approval[]>("/approvals").then(setApprovals).catch(() => setApprovals([]));
    void call<Execution[]>("/executions").then(setExecutions).catch(() => setExecutions([]));
    void call<MaestroSession[]>("/maestro/sessions").then(setMaestroSessions).catch(() => setMaestroSessions([]));
    if (selectedExecId) {
      void call<ExecutionDetail>(`/executions/${selectedExecId}`).then(setSelectedExec).catch(() => setSelectedExec(null));
    }
  }
  useEffect(() => { void refresh(); const h = setInterval(() => void refresh(), 5000); return () => clearInterval(h); }, []);
  useEffect(() => {
    if (!selected) { setRuns([]); return; }
    void call<Run[]>(`/tasks/${selected}/runs`).then(setRuns).catch(() => setRuns([]));
  }, [selected, tasks]);
  useEffect(() => {
    if (!selectedExecId) { setSelectedExec(null); return; }
    void call<ExecutionDetail>(`/executions/${selectedExecId}`).then(setSelectedExec).catch(() => setSelectedExec(null));
  }, [selectedExecId, executions]);

  async function createTask(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || request.trim().length < 5) { setMessage("Enter a task title and a requirement of at least 5 characters."); return; }
    setBusy(true);
    try {
      const x = await call<{id:string}>("/tasks", { method: "POST", body: JSON.stringify({ title, request, projectId: projectId || undefined }) });
      setTitle(""); setRequest(""); setSelected(x.id); await refresh();
    } catch (e) { setMessage(String(e)); } finally { setBusy(false); }
  }
  async function addProject() {
    setBusy(true); setMessage("A folder dialog is open on your computer. Choose your project folder…");
    try {
      const x = await call<{ cancelled?: boolean; id?: string; name?: string; savedToEnv?: boolean; alreadyRegistered?: boolean }>("/projects/pick", { method: "POST", body: "{}" });
      if (x.cancelled) { setMessage("No folder chosen."); return; }
      if (x.id) setProjectId(x.id);
      setMessage(x.alreadyRegistered ? `"${x.name}" is already registered.` : `Project "${x.name}" added.` + (x.savedToEnv === false ? " Note: could not update .env; it will be forgotten after a restart." : ""));
      await refresh();
    } catch (err) { setMessage(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  }
  /** Register a project from a typed/pasted/dropped path. The server applies the same guards as the dialog (must exist, not a drive root or the home folder). */
  async function registerProjectByPath(raw: string) {
    const p = raw.trim().replace(/^"|"$/g, "");
    if (!p) { setMessage("Paste a folder path or drag a folder here first."); return; }
    setBusy(true);
    try {
      const x = await call<{ id?: string; name?: string; savedToEnv?: boolean; alreadyRegistered?: boolean }>("/projects/register", { method: "POST", body: JSON.stringify({ path: p }) });
      setProjPathInput("");
      if (x.id) setProjectId(x.id);
      setMessage(x.alreadyRegistered ? `"${x.name}" is already registered.` : `Project "${x.name}" added.` + (x.savedToEnv === false ? " Note: could not update .env; it will be forgotten after a restart." : ""));
      await refresh();
    } catch (err) { setMessage(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  }
  const projectName = (id?: string | null) => projects.find(p => p.id === id)?.name ?? "no project";
  const selectedTask = tasks.find(t => t.id === selected);
  const sendContext = useContext && Boolean(selectedTask?.project_id);
  async function previewCtx() {
    if (!selected) return;
    setBusy(true);
    try {
      const files = ctxFiles.split(/\r?\n/).map(f => f.trim()).filter(Boolean);
      setPreview(await call(`/tasks/${selected}/context-preview`, { method: "POST", body: JSON.stringify({ files, autoPick }) }));
    } catch (err) { setMessage(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  }

  async function runAgent(agent: Agent) {
    if (!selected) return;
    const provider = providers.find(p => p.id === agent.defaultProvider && p.available)
      ?? providers.find(p => p.available);
    if (!provider) { setMessage("No provider configured. Demo provider should always be available."); return; }
    setBusy(true);
    try {
      const files = ctxFiles.split(/\r?\n/).map(f => f.trim()).filter(Boolean);
      const r = await call<{ note?: string; toolCalls?: Array<{ name: string; ok: boolean }>; context?: { included: string[]; skipped: Array<{ path: string; reason: string }> } }>(`/tasks/${selected}/run-agent`, { method: "POST", body: JSON.stringify({ agentId: agent.id, providerId: provider.id, includeContext: sendContext, autoPick, agentic, files }) });
      const c = r.context;
      setMessage(`${agent.name} completed using ${provider.id}` + (c ? ` · sent ${c.included.length} file(s): ${c.included.join(", ") || "none"}` + (c.skipped.length ? ` · skipped: ${c.skipped.map(x => `${x.path} (${x.reason})`).join(", ")}` : "") : " · task text only") + (r.toolCalls?.length ? ` · agent used ${r.toolCalls.length} file tool call(s)` : "") + (r.note ? ` · ${r.note}` : ""));
      setRuns(await call<Run[]>(`/tasks/${selected}/runs`));
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function approvePlan() {
    if (!selected) return;
    const plan = runs.map(r => `## ${r.agent_id}\n${r.output ?? r.error ?? r.status}`).join("\n\n");
    if (!plan.trim()) { setMessage("Run at least one agent before creating an approval."); return; }
    try {
      const approval = await call<{id:string}>("/tasks/" + selected + "/approval", { method:"POST", body: JSON.stringify({ plan, files: [] }) });
      await call(`/approvals/${approval.id}/decision`, { method:"POST", body: JSON.stringify({ approve: true }) });
      setMessage("Plan approval recorded.");
      await refresh();
    } catch (e) { setMessage(String(e)); }
  }

  const approvedPlanApprovals = approvals.filter(a => a.status === "approved");

  async function prepareExecution() {
    if (!prepareApprovalId) { setMessage("Select an approved plan approval first."); return; }
    setBusy(true);
    try {
      const x = await call<{id:string}>("/executions", { method: "POST", body: JSON.stringify({ approvalId: prepareApprovalId }) });
      setSelectedExecId(x.id);
      setMessage("Execution worktree prepared. The isolated worktree is not the project checkout.");
      await refresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function captureExec(id: string) {
    setBusy(true);
    try {
      await call(`/executions/${id}/capture`, { method: "POST" });
      setMessage("Diff captured. Review it below and approve or reject before applying.");
      await refresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function decideDiff(exec: ExecutionDetail, approve: boolean) {
    if (!exec.diff_approval_id) return;
    setBusy(true);
    try {
      await call(`/approvals/${exec.diff_approval_id}/decision`, { method: "POST", body: JSON.stringify({ approve, diffSha256: exec.diff_hash }) });
      setMessage(approve ? "Diff approved. Apply is only possible when the server runs with HACC_EXECUTOR=apply." : "Diff rejected.");
      await refresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function applyExec(x: Execution) {
    if (!x.diff_hash || !window.confirm(`Merge diff ${x.diff_hash.slice(0, 12)} into the project working tree?`)) return;
    setBusy(true);
    try {
      await call(`/executions/${x.id}/apply`, { method: "POST", body: JSON.stringify({ confirmDiffHash: x.diff_hash }) });
      setMessage("Approved diff applied to the project working tree.");
      await refresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function discardExec(id: string) {
    setBusy(true);
    try {
      await call(`/executions/${id}/discard`, { method: "POST" });
      setMessage("Execution worktree discarded.");
      await refresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  const diffApproved = selectedExec?.diff_approval_id
    && approvals.find(a => a.id === selectedExec.diff_approval_id)?.status === "approved";

  async function linkMaestro(sessionRef: string) {
    if (!selected) { setMessage("Select a task first."); return; }
    setBusy(true);
    try {
      await call(`/maestro/tasks/${selected}/link-maestro`, { method: "POST", body: JSON.stringify({ sessionRef }) });
      setMessage(`Linked task to Maestro session ${sessionRef}.`);
      await refresh();
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-icon"><Command size={21}/></div><div><b>Agent Gatehouse</b><small>Local agent orchestrator</small></div></div>
      {([["overview", "Overview", Activity], ["projects", "Projects", FolderGit2], ["agents", "Specialist agents", Bot], ["results", "Results & approval", ShieldCheck], ["chats", "Chat hub", MessagesSquare]] as const).map(([id, label, Icon]) =>
        <button key={id} className="nav" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })}><Icon size={17}/> {label}</button>)}
      {executorLevel !== "off" && <button className="nav" onClick={() => document.getElementById("executor")?.scrollIntoView({ behavior: "smooth" })}><FolderGit2 size={17}/> Executor</button>}
      {maestroOn && <button className="nav" onClick={() => document.getElementById("maestro")?.scrollIntoView({ behavior: "smooth" })}><TerminalSquare size={17}/> Maestro</button>}
      <div className="side-note"><LockKeyhole size={16}/><span><b>Controlled mode</b><small>Execution stays behind approvals.</small></span></div>
      <div className="version">MVP 0.2 · Local-first</div>
    </aside>
    <main className="main">
      <header id="overview"><div><div className="eyebrow">WORKSPACE / OVERVIEW</div><h1>Agent Gatehouse</h1><p>Coordinate analysis agents before any project execution.</p></div><button className="ghost" onClick={() => void refresh()}><RefreshCw size={15}/> Refresh</button></header>
      <div className="status-line"><span className="green-dot"/>{message}<span className="local-tag">127.0.0.1</span></div>
      <RunCard call={call} projects={projects} tasks={tasks} onAddProject={() => void addProject()} onOpen={id => { setSelected(id); setCockpitTask(id); void refresh(); }}/>
      <section className="stats">
        <div className="stat"><span>Registered agents</span><b>{agents.length.toString().padStart(2,"0")}</b><small>Role-based specialists</small></div>
        <div className="stat"><span>Configured providers</span><b>{providers.filter(p=>p.available).length.toString().padStart(2,"0")}</b><small>Including demo provider</small></div>
        <div className="stat"><span>Tasks</span><b>{tasks.length.toString().padStart(2,"0")}</b><small>Persisted in SQLite</small></div>
        <div className="stat"><span>Executor level</span><b className="locked">{executorLevel === "off" ? "LOCKED" : executorLevel.toUpperCase()}</b><small>{executorLevel === "off" ? "Set HACC_EXECUTOR to enable" : executorLevel === "apply" ? "Apply gated per diff approval" : "Dry-run / capture only"}</small></div>
      </section>
      <section className="panel" id="projects">
        <div className="panel-head"><div><h2>Projects</h2><p>Each task belongs to one project folder. Pick a folder in the dialog, or type / paste / drag a folder path below.</p></div><span className="pill">{projects.length} registered</span></div>
        {projects.map(p => <div className="task-row" key={p.id}><span><b>{p.name}</b><small>{p.root_path}</small></span></div>)}
        <div className="add-project-row">
          <button className="ghost" type="button" disabled={busy} onClick={() => void addProject()}><FolderGit2 size={15}/> Add project — choose a folder…</button>
          <span className="or-sep">or</span>
          <input
            className="path-input"
            value={projPathInput}
            onChange={e => setProjPathInput(e.target.value)}
            onDragOver={e => e.preventDefault()}
            onDrop={e => { e.preventDefault(); const t = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain"); setProjPathInput(t.trim()); }}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void registerProjectByPath(projPathInput); } }}
            placeholder="…or paste / drag a folder path here, e.g. E:\Project\my-app"
          />
          <button className="ghost" type="button" disabled={busy || !projPathInput.trim()} onClick={() => void registerProjectByPath(projPathInput)}>Use path</button>
        </div>
        <small className="proj-hint">Drag a folder from File Explorer into the box (or paste its path). The folder must exist; whole drives and your home folder are refused.</small>
      </section>
      <div className="content-grid">
        <section className="panel task-panel">
          <div className="panel-head"><div><h2>New task</h2><p>Submit a request for independent agent analysis.</p></div><span className="pill">Analysis only</span></div>
          <form onSubmit={createTask}>
            <label>Task title<input required value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. Design employee shift scheduling"/></label>
            <label>Project<select value={projectId} onChange={e=>setProjectId(e.target.value)}><option value="">(no project: analysis only)</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label>Requirement<textarea required minLength={5} rows={5} value={request} onChange={e=>setRequest(e.target.value)} placeholder="Describe the goal, constraints and expected outcome…"/></label>
            <button className="primary" type="submit" disabled={busy}><Plus size={16}/> Create task</button>
          </form>
          <div className="task-list-head"><h3>Recent tasks</h3><span>{tasks.length} total</span></div>
          {tasks.length === 0 ? <div className="empty">No tasks yet. Create your first orchestration task.</div> : tasks.map(t=><button key={t.id} className={`task-row ${selected===t.id?"chosen":""}`} onClick={()=>setSelected(t.id)}><span><b>{t.title}</b><small>{projectName(t.project_id)} · {new Date(t.created_at).toLocaleString()}</small></span><em>{t.status}</em></button>)}
        </section>
        <section className="panel agents-panel" id="agents">
          <div className="panel-head"><div><h2>Specialist agents</h2><p>Run agents independently against the selected task.</p></div></div>
          {!selected && <div className="notice"><CircleAlert size={17}/><span>Step 1: create a task on the left (or click one in "Recent tasks"). Run buttons unlock once a task is selected.</span></div>}
          <div className="ctx-box">
            {!selectedTask?.project_id
              ? <div className="notice warn"><CircleAlert size={17}/><span><b>No project on this task</b>, so the agent sees only your text and cannot read any code. Create the task with a Project selected (Projects panel → Add project).</span></div>
              : <label className="ctx-check"><input type="checkbox" checked={useContext} onChange={e=>setUseContext(e.target.checked)}/> Send project files of "{projectName(selectedTask.project_id)}" to the agent (file tree, README/package.json and the files related to the task)</label>}
            {sendContext && <>
              <button className="ghost" type="button" disabled={busy} onClick={() => void previewCtx()}>Preview what will be sent (free, no model call)</button>
              {preview && <small>{preview.included.length} file(s), {Math.round(preview.bytes / 1024)} KB: {preview.included.join(", ") || "none"}{preview.skipped.length ? ` · skipped: ${preview.skipped.map(x => `${x.path} (${x.reason})`).join(", ")}` : ""}</small>}
              <label className="ctx-check"><input type="checkbox" checked={autoPick} onChange={e=>setAutoPick(e.target.checked)}/> Auto-pick the files most related to the task (searches names and contents locally)</label>
              <label className="ctx-check"><input type="checkbox" checked={agentic} onChange={e=>setAgentic(e.target.checked)}/> Let the agent open more files itself (read-only tools, up to 12 calls; Anthropic / OpenAI-compatible providers, uses more tokens)</label>
              <textarea rows={3} value={ctxFiles} onChange={e=>setCtxFiles(e.target.value)} placeholder={"Optional: files you always want included, one relative path per line\nsrc/auth/login.ts"}/>
              <small>Read-only, max 20 files / 120 KB. Secrets (.env, keys), node_modules and symlinks are never sent. With a real provider (Anthropic/OpenAI/CLI) this content leaves your machine; the demo provider stays local.</small>
            </>}
          </div>
          <SkillsPicker call={call} taskId={selected || undefined}/>
          {agents.map(a=><div className="agent-row" key={a.id}><div className="agent-avatar"><Bot size={18}/></div><div className="agent-info"><b>{a.name}</b><small>{a.description}</small><span>Preferred: {a.defaultProvider}</span></div><button className="run-btn" disabled={!selected || busy} title={selected ? `Run ${a.name}` : "Create or select a task first"} onClick={()=>void runAgent(a)}>Run</button></div>)}
          <div className="notice"><CircleAlert size={17}/><span>By default an agent receives only the task text. Tick "Send project context" above to include a read-only snapshot of the project.</span></div>
        </section>
      </div>
      <ChatHub call={call}/>
      <section className="panel results" id="results">
        <div className="panel-head"><div><h2>Agent results</h2><p>{selectedTask ? `Task: ${selectedTask.title} · Project: ${projectName(selectedTask.project_id)}` : "Select or create a task"}</p></div><div className="inline-form"><button className="ghost" disabled={!selected} onClick={()=>selected && setExportReq({ title: `Whole task: ${selectedTask?.title ?? ""}`, load: exportMd(`/tasks/${selected}/export`), offerDiff: true })}>Export task .md</button><button className="ghost" disabled={!runs.length} onClick={()=>void approvePlan()}><CheckCircle2 size={15}/> Record plan approval</button></div></div>
        {!runs.length ? <div className="empty">No agent runs yet.</div> : runs.map(r=><article className="result" key={r.id}><div className="result-top"><b>{r.agent_id}</b><span className={`run-status ${r.status}`}>{r.status}</span><small>{r.provider_id}</small>{r.output && r.status === "completed" && <button className="ghost" style={{ marginLeft: "auto" }} onClick={() => setHandoffRun(r)}>Hand off…</button>}{r.status !== "running" && (r.output || r.error) && <button className="ghost" style={r.output && r.status === "completed" ? undefined : { marginLeft: "auto" }} onClick={() => selected && setExportReq({ title: `${r.agent_id} result`, load: exportMd(`/tasks/${selected}/runs/${r.id}/export`) })}>Export .md</button>}</div><pre>{r.output ?? r.error ?? "No output"}</pre></article>)}
      </section>
      {executorLevel !== "off" && <section className="panel results" id="executor">
        <div className="panel-head"><div><h2>Controlled executor</h2><p>Worktree-isolated executions. Nothing touches the project tree until an approved diff is applied.</p></div><span className="pill">{executorLevel}</span></div>
        <div className="exec-prepare">
          <select value={prepareApprovalId} onChange={e=>setPrepareApprovalId(e.target.value)}>
            <option value="">Select an approved plan approval…</option>
            {approvedPlanApprovals.map(a=><option key={a.id} value={a.id}>{a.id.slice(0,8)} · {a.task_id.slice(0,8)} · approved</option>)}
          </select>
          <button className="ghost" disabled={busy || !prepareApprovalId} onClick={()=>void prepareExecution()}><FolderGit2 size={15}/> Prepare execution</button>
        </div>
        {!approvedPlanApprovals.length && <div className="notice"><CircleAlert size={17}/><span>This is the manual panel and nothing is selectable yet because no plan has been approved. The easy way: use <b>Run a task</b> at the top. It creates and approves the plan with you and fills this panel for you.</span></div>}
        <FanOut call={call} providers={providers} approvals={approvedPlanApprovals.map(a=>({ id: a.id, label: `${a.id.slice(0,8)} · ${a.task_id.slice(0,8)}` }))} onDone={()=>setExecutions(x=>[...x])}/>
        {!executions.length ? <div className="empty">No executions yet.</div> : executions.map(x=><article className="result" key={x.id}>
          <div className="result-top"><b>{x.id.slice(0,8)}</b><span className={`run-status ${x.status}`}>{x.status}</span><small>base {x.base_commit.slice(0,7)}{x.group_id ? ` · parallel group ${x.group_id.slice(0,4)}` : ""}</small></div>
          <div className="exec-actions">
            <button className="ghost" onClick={()=>setSelectedExecId(x.id)}>View</button>
            {x.status !== "applied" && x.status !== "discarded" && <button className="ghost" disabled={busy} onClick={()=>void captureExec(x.id)}>Capture diff</button>}
            {x.status !== "applied" && x.status !== "discarded" && <button className="ghost" disabled={busy} onClick={()=>void discardExec(x.id)}>Discard</button>}
            {x.status === "captured" && diffApproved && executorLevel === "apply" && <button className="primary" disabled={busy} onClick={()=>void applyExec(x)}>Apply approved diff</button>}
          </div>
        </article>)}
        {selectedExec && <article className="result">
          <div className="result-top"><b>Execution {selectedExec.id.slice(0,8)}</b><span className={`run-status ${selectedExec.status}`}>{selectedExec.status}</span><small>expires {new Date(selectedExec.expires_at).toLocaleTimeString()}</small></div>
          {selectedExec.diff_text ? <>
            <pre className="diff-view">{selectedExec.diff_text}</pre>
            <div className="exec-actions">
              <button className="ghost" disabled={busy} onClick={()=>void decideDiff(selectedExec, true)}><CheckCircle2 size={15}/> Approve diff</button>
              <button className="ghost" disabled={busy} onClick={()=>void decideDiff(selectedExec, false)}><CircleAlert size={15}/> Reject diff</button>
            </div>
          </> : <div className="empty">No diff captured yet. Run "Capture diff" after editing files in the worktree.</div>}
          {(selectedExec.status === "prepared" || selectedExec.status === "captured") && <Orchestrate call={call} exec={selectedExec} providers={providers} onChanged={()=>setExecutions(x=>[...x])}/>}
        </article>}
      </section>}
      {maestroOn && <section className="panel results" id="maestro">
        <div className="panel-head"><div><h2>Maestro sessions</h2><p>Read-only snapshots of the Maestro state directory. Parsed status arrives in a later release.</p></div><span className="pill">read-only</span></div>
        {!maestroSessions.length ? <div className="empty">No Maestro snapshots yet.</div> : maestroSessions.map(s =>
          <article className="result" key={s.session_ref}>
            <div className="result-top"><b>{s.session_ref}</b><span className="run-status">{s.status}</span><small>captured {new Date(s.captured_at).toLocaleString()}</small></div>
            <pre className="diff-view">{s.preview}</pre>
            <div className="exec-actions"><button className="ghost" disabled={busy || !selected} onClick={() => void linkMaestro(s.session_ref)}>Link to current task</button></div>
          </article>)}
      </section>}
      <footer>HACC is a local orchestration control plane. Execution requires an approved plan, a captured diff and an explicit apply decision.</footer>
    </main>
    {exportReq && <ExportModal call={call} title={exportReq.title} load={exportReq.load} offerDiff={exportReq.offerDiff} onClose={() => setExportReq(null)}/>}
    {handoffRun && selected && <HandoffModal call={call} taskId={selected} run={handoffRun} onClose={() => setHandoffRun(null)} onOpenTask={id => { void refresh(); setSelected(id); setCockpitTask(id); }}/>}
    {cockpitTask && <RunModal call={call} taskId={cockpitTask} onClose={() => setCockpitTask("")} onChanged={() => void refresh()}/>}
  </div>;
}