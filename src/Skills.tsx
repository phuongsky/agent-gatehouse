import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";

type Call = <T>(url: string, init?: RequestInit) => Promise<T>;
interface Skill { id: string; name: string; description: string; scope: "user" | "project"; source: "claude" | "agh"; suggested: boolean; attached: boolean }
interface Preview { text: string; truncated: boolean }
const WHERE = (s: Skill) => `${s.scope === "project" ? "This project" : "Your computer"} · ${s.source === "claude" ? ".claude/skills" : ".agh/skills"}`;

/** Choose which skills (SKILL.md folders) the agents get for this task. The choice is saved as you tick. */
export function SkillsPicker({ call, taskId }: { call: Call; taskId?: string }) {
  const [skills, setSkills] = useState<Skill[]>([]); const [skipped, setSkipped] = useState(0);
  const [chosen, setChosen] = useState<string[]>([]); const [reviewed, setReviewed] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null); const [prev, setPrev] = useState<Preview | null>(null);
  const [err, setErr] = useState(""); const [loaded, setLoaded] = useState(false);

  async function load() {
    setErr("");
    try {
      const r = await call<{ skills: Skill[]; skipped: unknown[] }>(`/skills${taskId ? `?taskId=${encodeURIComponent(taskId)}` : ""}`);
      setSkills(r.skills); setSkipped(r.skipped.length); setChosen(r.skills.filter(s => s.attached).map(s => s.id)); setLoaded(true);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }
  useEffect(() => { setLoaded(false); setOpen(null); setPrev(null); setReviewed([]); }, [taskId]);

  async function show(id: string): Promise<string[] | undefined> {
    if (open === id) { setOpen(null); return reviewed; }
    setOpen(id); setPrev(null);
    try { const p = await call<Preview>(`/skills/preview?id=${encodeURIComponent(id)}${taskId ? `&taskId=${encodeURIComponent(taskId)}` : ""}`); setPrev(p); setReviewed(r => [...new Set([...r, id])]); return [...new Set([...reviewed, id])]; }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }
  async function toggle(s: Skill) {
    if (!taskId) { setErr("Select or create a task first."); return; }
    const next = chosen.includes(s.id) ? chosen.filter(x => x !== s.id) : [...chosen, s.id];
    let rev = reviewed;
    if (next.includes(s.id) && s.scope === "project" && !reviewed.includes(s.id)) { rev = (await show(s.id)) ?? reviewed; if (!rev.includes(s.id)) return; }
    try { await call(`/tasks/${taskId}/skills`, { method: "POST", body: JSON.stringify({ ids: next, reviewed: rev }) }); setChosen(next); setErr(""); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }

  return <details className="ctx-box" onToggle={e => { if ((e.currentTarget as HTMLDetailsElement).open && !loaded) void load(); }}>
    <summary><Sparkles size={13}/> Skills {chosen.length ? `(${chosen.length} chosen)` : ""}</summary>
    <small>Reusable instructions (SKILL.md) from <code>~/.claude/skills</code>, <code>.claude/skills</code> and <code>.agh/skills</code>. Chosen skills are given to the agents as reference text. Scripts inside a skill are never run.</small>
    {err && <div className="notice warn"><span>{err}</span></div>}
    {loaded && !skills.length && <div className="empty">No skills found.{skipped ? ` ${skipped} skipped (too large or unreadable).` : ""} Put a folder with a SKILL.md in <code>.agh/skills/&lt;name&gt;/</code> inside your project.</div>}
    {skills.map(s => <div key={s.id} style={{ marginTop: 6 }}>
      <label className="ctx-check" style={{ alignItems: "flex-start" }}><input type="checkbox" checked={chosen.includes(s.id)} disabled={!taskId} onChange={() => void toggle(s)}/>
        <span><b>{s.name}</b>{s.suggested && <span className="pill" style={{ marginLeft: 6 }}>suggested</span>}<br/><small>{WHERE(s)}{s.description ? ` — ${s.description}` : ""}</small></span></label>
      <button className="ghost" style={{ marginLeft: 24 }} onClick={() => void show(s.id)}>{open === s.id ? "Hide text" : "Read text"}</button>
      {open === s.id && (prev ? <pre className="diff-view" style={{ maxHeight: 240 }}>{prev.text}</pre> : <small> Loading…</small>)}
      {s.scope === "project" && !chosen.includes(s.id) && <small style={{ display: "block", marginLeft: 24 }}>Project skills come from the repository: you will be shown the text before it is used.</small>}
    </div>)}
  </details>;
}
