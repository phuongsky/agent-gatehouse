import { useRef, useState } from "react";
import { splitSections } from "./split-sections";
import { ExportModal } from "./Export";
import { X, Scissors, TextSelect, Plus, Trash2 } from "lucide-react";

type Call = <T>(url: string, init?: RequestInit) => Promise<T>;
interface Item { instruction: string; excerpt: string; target: string; files: string; skipPlan: boolean }
const AGENTS = [["auto", "Choose for me"], ["claude-code", "Claude Code (CLI)"], ["codex", "Codex (CLI)"], ["other", "My IDE agent (Cline, Roo Code, Antigravity…)"]];
const blank = (): Item => ({ instruction: "", excerpt: "", target: "auto", files: "", skipPlan: false });

export function HandoffModal({ call, taskId, run, onClose, onOpenTask }: { call: Call; taskId: string; run: { id: string; agent_id: string; output?: string }; onClose: () => void; onOpenTask: (id: string) => void }) {
  const [items, setItems] = useState<Item[]>([]); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ children: Array<{ taskId: string; title: string }>; warnings: string[] } | null>(null);
  const [exporting, setExporting] = useState(false);
  const pre = useRef<HTMLPreElement>(null);
  const text = run.output ?? "";
  const patch = (i: number, p: Partial<Item>) => setItems(xs => xs.map((x, k) => (k === i ? { ...x, ...p } : x)));

  function addSelection() {
    const sel = window.getSelection(); const s = sel?.toString().trim() ?? "";
    if (!s || !sel?.anchorNode || !pre.current?.contains(sel.anchorNode)) { setErr("Select some text inside the result first (drag with the mouse), then press this button."); return; }
    setErr(""); setItems(xs => [...xs, { ...blank(), excerpt: s }].slice(0, 8));
  }
  function split() {
    const parts = splitSections(text);
    if (parts.length > 8) setErr(`The result has ${parts.length} sections; the first 8 were added. Hand off the rest in a second round.`); else setErr("");
    setItems(parts.slice(0, 8).map(p => ({ ...blank(), excerpt: p, instruction: "Implement this part of the analysis." })));
  }
  async function send() {
    setBusy(true); setErr("");
    try {
      const r = await call<{ children: Array<{ taskId: string; title: string }>; warnings: string[] }>(`/tasks/${taskId}/handoff`, { method: "POST", body: JSON.stringify({ runId: run.id, items: items.map(x => ({
        instruction: x.instruction.trim() || undefined, excerpt: x.excerpt.trim() || undefined, target: x.target, skipPlan: x.skipPlan,
        files: x.files.split(/[\r\n,]+/).map(f => f.trim()).filter(Boolean) })) }) });
      setDone(r);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  return <><div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><div className="modal" role="dialog" aria-modal="true" style={{ width: "min(980px,100%)" }}>
    <div className="modal-head"><div><b>Hand this result to the next agent(s)</b><small>Pick the part you want, add your own instruction, choose who does it. Each piece becomes its own task with its own approvals.</small></div><button className="ghost" onClick={onClose} aria-label="Close"><X size={15}/></button></div>
    <div className="modal-body">
      {done ? <>
        <div className="notice"><span>{done.children.length} follow-up task(s) created. Open one to plan, approve and run it. Nothing has run yet.</span></div>
        {done.warnings.map(w => <div key={w} className="notice warn"><span>{w}</span></div>)}
        {done.children.map(c => <div key={c.taskId} className="inline-form"><span style={{ flex: 1 }}>{c.title}</span><button className="primary" onClick={() => { onOpenTask(c.taskId); onClose(); }}>Open</button></div>)}
      </> : <>
        <div className="inline-form" style={{ flexWrap: "wrap" }}>
          <button className="ghost" onClick={addSelection}><TextSelect size={14}/> Add selected text as a piece</button>
          <button className="ghost" onClick={split}><Scissors size={14}/> Split into sections</button>
          <button className="ghost" onClick={() => setItems(xs => [...xs, blank()].slice(0, 8))}><Plus size={14}/> Empty piece (instruction only)</button>
        </div>
        <pre ref={pre} className="diff-view" style={{ maxHeight: 220, userSelect: "text" }}>{text || "(this result has no text)"}</pre>
        {err && <div className="notice warn"><span>{err}</span></div>}
        {!items.length && <small>Select a passage above, or split the result into sections. You can also write an instruction without any excerpt.</small>}
        {items.map((x, i) => <div key={i} className="ctx-box">
          <div className="inline-form"><b style={{ fontSize: 12 }}>Piece {i + 1}</b><span style={{ flex: 1 }}/><button className="ghost" onClick={() => setItems(xs => xs.filter((_, k) => k !== i))} aria-label="Remove"><Trash2 size={13}/></button></div>
          <textarea rows={2} value={x.instruction} onChange={e => patch(i, { instruction: e.target.value })} placeholder="Your instruction for this piece, e.g. “Fix only the email validation; don’t change the UI.”"/>
          <textarea rows={4} value={x.excerpt} onChange={e => patch(i, { excerpt: e.target.value })} placeholder="Text taken from the result (you can edit or trim it)"/>
          <div className="inline-form" style={{ flexWrap: "wrap" }}>
            <select value={x.target} onChange={e => patch(i, { target: e.target.value })} style={{ marginTop: 0, maxWidth: 300 }}>{AGENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <input className="path-input" placeholder="Files it may change (optional, comma or line separated)" value={x.files} onChange={e => patch(i, { files: e.target.value })}/>
            <label className="ctx-check"><input type="checkbox" checked={x.skipPlan} onChange={e => patch(i, { skipPlan: e.target.checked })}/> Use this text as the plan (skip AI planning)</label>
          </div>
        </div>)}
        <div className="modal-actions"><button className="ghost" disabled={!items.length} onClick={() => setExporting(true)}>Export pieces as .md</button><button className="primary" disabled={busy || !items.length} onClick={() => void send()}>Create {items.length || ""} follow-up task{items.length === 1 ? "" : "s"}</button></div>
      </>}
    </div></div></div>
    {exporting && <ExportModal call={call} title={`${items.length} piece(s) from ${run.agent_id}'s result`} onClose={() => setExporting(false)} load={async () => items.map((x, i) => ({
      name: `Piece ${i + 1} - ${(x.instruction || x.excerpt).split(/\r?\n/).find(l => l.trim())?.slice(0, 40) ?? "piece"}`,
      markdown: [`# Piece ${i + 1}`, "", `Target: ${x.target}${x.files.trim() ? ` · Files: ${x.files.trim()}` : ""}`, "", x.instruction.trim() ? `## Instruction\n\n${x.instruction.trim()}\n` : "", x.excerpt.trim() ? `## Excerpt from ${run.agent_id}'s result\n\n${x.excerpt.trim().split(/\r?\n/).map(l => `> ${l}`).join("\n")}\n` : ""].filter(Boolean).join("\n")
    }))}/>}
  </>;
}
