import { Router } from "express";
import { z } from "zod";
import { query } from "../db.js";
import { requireToken } from "../auth.js";
import { createExecution, captureExecution, applyExecution, discardExecution, submitPackage } from "./executions.js";

export const executorRouter = Router();
executorRouter.use(requireToken);

const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

executorRouter.get("/", (_req, res) =>
  res.json(query("SELECT id,task_id,project_id,status,base_commit,tip_commit,diff_hash,created_at,updated_at,expires_at FROM executions ORDER BY created_at DESC")));

executorRouter.get("/:id", (req, res) => {
  const rows = query("SELECT * FROM executions WHERE id=?", [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: "Execution not found." });
  res.json(rows[0]);
});

executorRouter.post("/", async (req, res) => {
  const body = z.object({ approvalId: z.string().min(1) }).parse(req.body);
  try { res.status(201).json(await createExecution(body.approvalId)); }
  catch (e) { res.status(400).json({ error: errorOf(e) }); }
});

executorRouter.post("/:id/package", async (req, res) => {
  try { res.json(await submitPackage(req.params.id!, req.body)); }
  catch (e) { res.status(400).json({ error: errorOf(e) }); }
});

executorRouter.post("/:id/capture", async (req, res) => {
  try { res.json(await captureExecution(req.params.id!)); }
  catch (e) { res.status(400).json({ error: errorOf(e) }); }
});

executorRouter.post("/:id/apply", async (req, res) => {
  try { res.json(await applyExecution(req.params.id!, typeof req.body?.confirmDiffHash === "string" ? req.body.confirmDiffHash : undefined)); }
  catch (e) { res.status(400).json({ error: errorOf(e) }); }
});

executorRouter.post("/:id/discard", async (req, res) => {
  try { res.json(await discardExecution(req.params.id!)); }
  catch (e) { res.status(400).json({ error: errorOf(e) }); }
});