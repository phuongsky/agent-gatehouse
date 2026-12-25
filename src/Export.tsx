import { useEffect, useState } from "react";
import { X, Download, Folder, ClipboardCopy, FolderOpen } from "lucide-react";

type Call = <T>(url: string, init?: RequestInit) => Promise<T>;
export interface ExportFile { name: string; markdown: string }
type Dest = "download" | "exports" | "folder" | "clipboard";
const KEY = "hacc.export.folder";
const remember = (v?: string) => { try { if (v === undefined) return localStorage.getItem(KEY) ?? ""; localStorage.setItem(KEY, v); } catch { /* storage can be unavailable in a webview */ } return v ?? ""; };

/** `load(withDiff)` returns the files to export; it is called again when the "include diffs" box changes. */
export function ExportModal({ call, title, load, offerDiff, onClose }: { call: Call; title: string; load: (withDiff: boolean) => Promise<ExportFile[]>; offerDiff?: boolean; onClose: () => void }) {
  const [files, setFiles] = useState<ExportFile[]>([]);
  const [withDiff, setWithDiff] = useState(false); const [combine, setCombine] = useState(false);
  const [dest, setDest] = useState<Dest>("exports"); const [folder, setFolder] = useState(remember());
  const [info, setInfo] = useState<{ exportsDir: string; canPickFolder: boolean } | null>(null);
  const [msg, setMsg] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);

  useEffect(() => { void call<{ exportsDir: string; canPickFolder: boolean }>("/export/info").then(setInfo).catch(() => undefined); }, [call]);
  useEffect(() => { setErr(""); load(withDiff).then(setFiles).catch(e => setErr(e instanceof Error ? e.message : String(e))); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [withDiff]);

  const out: ExportFile[] = combine && files.length > 1
    ? [{ name: files[0]!.name.replace(/\.md$/i, "") + " (combined)", markdown: files.map(f => f.markdown.replace(/^---[\s\S]*?\n---\n/, "")).join("\n\n---\n\n") }]
    : files;
  const rename = (i: number, name: string) => setFiles(fs => fs.map((f, k) => (k === i ? { ...f, name } : f)));

  async function pick() {
    setErr("");
    try { const r = await call<{ path?: string; cancelled?: boolean }>("/export/pick-folder", { method: "POST", body: "{}" }); if (r.path) { setFolder(r.path); remember(r.path); } }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }
  async function go() {
    setBusy(true); setErr(""); setMsg("");
    try {
      if (dest === "clipboard") { await navigator.clipboard.writeText(out.map(f => f.markdown).join("\n\n---\n\n")); setMsg("Copied to the clipboard."); }
      else if (dest === "download") {
        for (const f of out) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([f.markdown], { type: "text/markdown;charset=utf-8" })); a.download = f.name.endsWith(".md") ? f.name : `${f.name}.md`; document.body.appendChild(a); a.click(); a.remove(); }
        setMsg("Download started. If nothing appears (some embedded views block downloads), choose another destination.");
      } else {
        const r = await call<{ saved: Array<{ path: string }> }>("/export/save", { method: "POST", body: JSON.stringify({ files: out, dest: dest === "exports" ? { kind: "exports" } : { kind: "folder", dir: folder.trim() } }) });
        if (dest === "folder") remember(folder.trim());
        setMsg(`Saved: ${r.saved.map(s => s.path).join(" · ")}`);
      }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  const canFolder = info?.canPickFolder !== false;
  const opt = (v: Dest, icon: JSX.Element, label: string, hint: string, disabled = false) =>
    <label className="ctx-check" style={{ alignItems: "flex-start", opacity: disabled ? 0.5 : 1 }}><input type="radio" name="exp-dest" disabled={disabled} checked={dest === v} onChange={() => setDest(v)}/><span>{icon} <b>{label}</b><br/><small>{hint}</small></span></label>;

  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><div className="modal" role="dialog" aria-modal="true" style={{ width: "min(760px,100%)" }}>
    <div className="modal-head"><div><b>Export as Markdown</b><small>{title}</small></div><button className="ghost" onClick={onClose} aria-label="Close"><X size={15}/></button></div>
    <div className="modal-body">
      {files.map((f, i) => <div key={i} className="inline-form"><small style={{ whiteSpace: "nowrap" }}>File name</small><input className="path-input" value={f.name} onChange={e => rename(i, e.target.value)} disabled={combine && files.length > 1}/><small>{Math.ceil(f.markdown.length / 1024)} KB</small></div>)}
      {files.length > 1 && <label className="ctx-check"><input type="checkbox" checked={combine} onChange={e => setCombine(e.target.checked)}/> Combine into one file</label>}
      {offerDiff && <label className="ctx-check"><input type="checkbox" checked={withDiff} onChange={e => setWithDiff(e.target.checked)}/> Include code diffs (can make the file large)</label>}
      <b style={{ fontSize: 12 }}>Where to save</b>
      {opt("exports", <FolderOpen size={14}/>, "HACC exports folder", info ? info.exportsDir : "data/exports inside HACC's data folder")}
      {opt("folder", <Folder size={14}/>, "A folder I choose", "Pick it with the folder dialog or paste a full path. HACC never overwrites: an existing name gets “(2)”.", !canFolder)}
      {dest === "folder" && <div className="inline-form"><input className="path-input" value={folder} onChange={e => setFolder(e.target.value)} placeholder="C:\Users\you\Documents\notes"/><button className="ghost" disabled={!canFolder} onClick={() => void pick()}>Browse…</button></div>}
      {opt("download", <Download size={14}/>, "Download through the browser", "Your browser decides the folder. May be blocked inside the Antigravity/VS Code panel.")}
      {opt("clipboard", <ClipboardCopy size={14}/>, "Copy to the clipboard", "Paste into any editor or chat.")}
      <small>Secrets that look like API keys or tokens are masked in the exported text.</small>
      {err && <div className="notice warn"><span>{err}</span></div>}
      {msg && <div className="notice"><span style={{ wordBreak: "break-all" }}>{msg}</span></div>}
      <div className="modal-actions"><button className="primary" disabled={busy || !out.length || (dest === "folder" && !folder.trim())} onClick={() => void go()}>{dest === "clipboard" ? "Copy" : dest === "download" ? "Download" : "Save"} {out.length > 1 ? `${out.length} files` : "file"}</button></div>
    </div></div></div>;
}
