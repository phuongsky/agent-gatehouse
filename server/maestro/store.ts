import path from "node:path";
import { randomUUID } from "node:crypto";
import { query, run } from "../db.js";
import { readActiveSession } from "./reader.js";

const now = () => new Date().toISOString();

const audit = (type: string, details: unknown) =>
  run("INSERT INTO audit_events(event_type,actor,details_json,created_at) VALUES(?,?,?,?)",
    [type, "system", JSON.stringify(details), now()]);

export function captureSnapshot(stateDir: string): "captured" | "rejected" | "duplicate" {
  const sessionRef = path.basename(stateDir);
  let text: string;
  let mtime: string;
  try {
    ({ text, mtime } = readActiveSession(stateDir));
  } catch (e) {
    audit("maestro.snapshot.rejected", { stateDir, error: e instanceof Error ? e.message : String(e) });
    return "rejected";
  }
  if (query("SELECT id FROM maestro_snapshots WHERE session_ref=? AND source_mtime=?", [sessionRef, mtime]).length) {
    return "duplicate";
  }
  run(`INSERT INTO maestro_snapshots(id,session_ref,raw_status,status,data_json,source_mtime,captured_at)
       VALUES(?,?,?,?,?,?,?)`,
    [randomUUID(), sessionRef, text, "unknown", null, mtime, now()]);
  audit("maestro.snapshot.captured", { sessionRef, mtime });
  return "captured";
}