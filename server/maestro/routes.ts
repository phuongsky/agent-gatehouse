import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { query, run } from "../db.js";
import { requireToken } from "../auth.js";

export const maestroRouter = Router();
maestroRouter.use(requireToken);

const now = () => new Date().toISOString();

const audit = (type: string, details: unknown) =>
  run("INSERT INTO audit_events(event_type,actor,details_json,created_at) VALUES(?,?,?,?)",
    [type, "local-user", JSON.stringify(details), now()]);

maestroRouter.get("/sessions", (_req, res) =>
  res.json(query(
    `SELECT s.session_ref, s.status, s.source_mtime, s.captured_at,
            substr(s.raw_status, 1, 400) AS preview
     FROM maestro_snapshots s
     JOIN (SELECT session_ref, MAX(captured_at) AS latest
           FROM maestro_snapshots GROUP BY session_ref) m
       ON m.session_ref = s.session_ref AND m.latest = s.captured_at
     ORDER BY s.captured_at DESC`)));

maestroRouter.get("/sessions/:ref", (req, res) =>
  res.json(query("SELECT * FROM maestro_snapshots WHERE session_ref=? ORDER BY captured_at DESC", [req.params.ref])));

maestroRouter.post("/tasks/:id/link-maestro", (req, res) => {
  const body = z.object({ sessionRef: z.string().min(1) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "sessionRef is required." });
  const task = query("SELECT id FROM tasks WHERE id=?", [req.params.id]);
  if (!task.length) return res.status(404).json({ error: "Task not found." });
  if (!query("SELECT id FROM maestro_snapshots WHERE session_ref=?", [body.data.sessionRef]).length) {
    return res.status(400).json({ error: "Unknown Maestro session ref." });
  }
  run("UPDATE tasks SET maestro_session_ref=? WHERE id=?", [body.data.sessionRef, req.params.id]);
  audit("maestro.task.linked", { taskId: req.params.id, sessionRef: body.data.sessionRef, id: randomUUID() });
  res.json({ status: "linked" });
});