import { useEffect, useState } from "react";
import { Activity, Bot, CheckCircle2, CircleAlert, Command, FolderGit2, LockKeyhole, Plus, RefreshCw, ShieldCheck, TerminalSquare } from "lucide-react";

const API = "http://127.0.0.1:4317/api";
type Agent = { id: string; name: string; description: string; defaultProvider: string };
type Provider = { id: string; kind: string; available: boolean };
type Task = { id: string; title: string; request: string; status: string; created_at: string };
type Run = { id: string; agent_id: string; provider_id: string; status: string; output?: string; error?: string };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API}${url}`, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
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

  async function refresh() {
    try {
      const [a, p, t] = await Promise.all([
        call<Agent[]>("/agents"), call<Provider[]>("/providers"), call<Task[]>("/tasks")
      ]);
      setAgents(a); setProviders(p); setTasks(t);
      setSelected(old => old || t[0]?.id || "");
      setMessage("Local backend connected");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Backend unavailable"); }
  }
  useEffect(() => { void refresh(); const h = setInterval(() => void refresh(), 5000); return () => clearInterval(h); }, []);
  useEffect(() => {
    if (!selected) { setRuns([]); return; }
    void call<Run[]>(`/tasks/${selected}/runs`).then(setRuns).catch(() => setRuns([]));
  }, [selected, tasks]);

  async function createTask(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      const x = await call<{id:string}>("/tasks", { method: "POST", body: JSON.stringify({ title, request }) });
      setTitle(""); setRequest(""); setSelected(x.id); await refresh();
    } catch (e) { setMessage(String(e)); } finally { setBusy(false); }
  }
  async function runAgent(agent: Agent) {
    if (!selected) return;
    const provider = providers.find(p => p.id === agent.defaultProvider && p.available)
      ?? providers.find(p => p.available);
    if (!provider) { setMessage("No provider configured. Demo provider should always be available."); return; }
    setBusy(true);
    try {
      await call(`/tasks/${selected}/run-agent`, { method: "POST", body: JSON.stringify({ agentId: agent.id, providerId: provider.id }) });
      setMessage(`${agent.name} completed using ${provider.id}`);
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
      setMessage("Plan approval recorded. No source files were changed and no command was executed.");
    } catch (e) { setMessage(String(e)); }
  }

  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-icon"><Command size={21}/></div><div><b>Agent Gatehouse</b><small>Local agent orchestrator</small></div></div>
      <div className="nav active"><Activity size={17}/> Overview</div>
      <div className="nav"><Bot size={17}/> Agent workspace</div>
      <div className="nav"><FolderGit2 size={17}/> Projects</div>
      <div className="nav"><ShieldCheck size={17}/> Approvals</div>
      <div className="nav"><TerminalSquare size={17}/> Audit log</div>
      <div className="side-note"><LockKeyhole size={16}/><span><b>Controlled mode</b><small>Agents cannot write project files.</small></span></div>
      <div className="version">MVP 0.1.0 · Local-first</div>
    </aside>
    <main className="main">
      <header><div><div className="eyebrow">WORKSPACE / OVERVIEW</div><h1>Agent Gatehouse</h1><p>Coordinate analysis agents before any project execution.</p></div><button className="ghost" onClick={() => void refresh()}><RefreshCw size={15}/> Refresh</button></header>
      <div className="status-line"><span className="green-dot"/>{message}<span className="local-tag">127.0.0.1</span></div>
      <section className="stats">
        <div className="stat"><span>Registered agents</span><b>{agents.length.toString().padStart(2,"0")}</b><small>Role-based specialists</small></div>
        <div className="stat"><span>Configured providers</span><b>{providers.filter(p=>p.available).length.toString().padStart(2,"0")}</b><small>Including demo provider</small></div>
        <div className="stat"><span>Tasks</span><b>{tasks.length.toString().padStart(2,"0")}</b><small>Persisted in SQLite</small></div>
        <div className="stat"><span>Execution access</span><b className="locked">LOCKED</b><small>Approval does not execute code</small></div>
      </section>
      <div className="content-grid">
        <section className="panel task-panel">
          <div className="panel-head"><div><h2>New task</h2><p>Submit a request for independent agent analysis.</p></div><span className="pill">Analysis only</span></div>
          <form onSubmit={createTask}>
            <label>Task title<input required value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. Design employee shift scheduling"/></label>
            <label>Requirement<textarea required minLength={5} rows={5} value={request} onChange={e=>setRequest(e.target.value)} placeholder="Describe the goal, constraints and expected outcome…"/></label>
            <button className="primary" disabled={busy || !title.trim() || request.trim().length<5}><Plus size={16}/> Create task</button>
          </form>
          <div className="task-list-head"><h3>Recent tasks</h3><span>{tasks.length} total</span></div>
          {tasks.length === 0 ? <div className="empty">No tasks yet. Create your first orchestration task.</div> : tasks.map(t=><button key={t.id} className={`task-row ${selected===t.id?"chosen":""}`} onClick={()=>setSelected(t.id)}><span><b>{t.title}</b><small>{new Date(t.created_at).toLocaleString()}</small></span><em>{t.status}</em></button>)}
        </section>
        <section className="panel agents-panel">
          <div className="panel-head"><div><h2>Specialist agents</h2><p>Run agents independently against the selected task.</p></div></div>
          {agents.map(a=><div className="agent-row" key={a.id}><div className="agent-avatar"><Bot size={18}/></div><div className="agent-info"><b>{a.name}</b><small>{a.description}</small><span>Preferred: {a.defaultProvider}</span></div><button className="run-btn" disabled={!selected || busy} onClick={()=>void runAgent(a)}>Run</button></div>)}
          <div className="notice"><CircleAlert size={17}/><span>Each agent receives only the task text in this MVP. Project file context is not automatically exposed.</span></div>
        </section>
      </div>
      <section className="panel results">
        <div className="panel-head"><div><h2>Agent results</h2><p>{selected ? "Outputs for the selected task" : "Select or create a task"}</p></div><button className="ghost" disabled={!runs.length} onClick={()=>void approvePlan()}><CheckCircle2 size={15}/> Record plan approval</button></div>
        {!runs.length ? <div className="empty">No agent runs yet.</div> : runs.map(r=><article className="result" key={r.id}><div className="result-top"><b>{r.agent_id}</b><span className={`run-status ${r.status}`}>{r.status}</span><small>{r.provider_id}</small></div><pre>{r.output ?? r.error ?? "No output"}</pre></article>)}
      </section>
      <footer>HACC is a local orchestration control plane. It does not modify Antigravity MCP configuration or execute project code.</footer>
    </main>
  </div>;
}
