import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-mroutes-"));
process.env.HACC_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-mroutes-data-"));
process.env.HACC_MAESTRO_STATE_DIR = stateDir;
process.env.HACC_ALLOWED_MAESTRO_ROOTS = stateDir;
const { initDb, query, run } = await import("../db.js");
const { captureSnapshot } = await import("../maestro/store.js");
const { createTask } = await import("../orchestrator.js");
const { getToken } = await import("../auth.js");

const stateFile = path.join(stateDir, "state", "active-session.md");

async function req(app: any, method: string, url: string, body?: unknown) {
  const server = app.listen(0);
  await new Promise(r => server.once("listening", r));
  const port = (server.address() as any).port;
  const r = await fetch(`http://127.0.0.1:${port}${url}`, {
    method,
    headers: { "Content-Type": "application/json", "X-HACC-Token": getToken() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  server.close();
  return { status: r.status, json: await r.json().catch(() => null) };
}

let app: any;

beforeAll(async () => {
  await initDb();
  const express = (await import("express")).default;
  const { maestroRouter } = await import("./routes.js");
  app = express();
  app.use(express.json());
  app.use("/api/maestro", maestroRouter);
});

describe("maestro routes", () => {
  it("returns an empty list on a fresh db", async () => {
    const res = await req(app, "GET", "/api/maestro/sessions");
    expect(res.status).toBe(200);
    expect(res.json).toEqual([]);
  });

  it("lists snapshots newest first with unknown status", async () => {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, "v1");
    captureSnapshot(stateDir);
    // Different mtime so the dedup does not kick in.
    const t = new Date(Date.now() - 5000);
    fs.writeFileSync(stateFile, "v2");
    fs.utimesSync(stateFile, t, t);
    captureSnapshot(stateDir);
    const res = await req(app, "GET", "/api/maestro/sessions");
    expect(res.status).toBe(200);
    const rows = res.json as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0].session_ref).toBe(path.basename(stateDir));
    expect(rows[0].status).toBe("unknown");
    expect(rows[0].preview).toBe("v2");
  });

  it("rejects unknown refs and links known ones", async () => {
    const res = await req(app, "GET", "/api/maestro/sessions");
    const ref = (res.json as any[])[0].session_ref;
    const taskId = createTask("t", "link this");
    const bad = await req(app, "POST", `/api/maestro/tasks/${taskId}/link-maestro`, { sessionRef: "nope" });
    expect(bad.status).toBe(400);
    const ok = await req(app, "POST", `/api/maestro/tasks/${taskId}/link-maestro`, { sessionRef: ref });
    expect(ok.status).toBe(200);
    const task = query<any>("SELECT maestro_session_ref FROM tasks WHERE id=?", [taskId])[0];
    expect(task.maestro_session_ref).toBe(ref);
    const audit = query<any>("SELECT * FROM audit_events WHERE event_type='maestro.task.linked'");
    expect(audit.length).toBeGreaterThan(0);
    void run; // keep import used if lint complains
  });
});