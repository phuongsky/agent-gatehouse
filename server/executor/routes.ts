import { Router } from "express";
import { z } from "zod";
import { query } from "../db.js";
import { requireToken } from "../auth.js";
import { startDispatch, startRevise, startSplit, fanOut, listDispatches, buildWorkOrder } from "../dispatch/dispatch.js";
import { reviewExecution, listReviews } from "../dispatch/review.js";
import { TARGETS } from "../dispatch/targets.js";
import { chatHubEnabled, listSessions } from "../chat-hub/index.js";
import { config } from "../config.js";
import { createExecution, captureExecution, applyExecution, discardExecution, submitPackage } from "./executions.js";
/** Express 4 does not catch rejected promises: forward them to the JSON error handler instead of crashing the server. */
const ah = (fn: (req: any, res: any, next: any) => Promise<unknown>) => (req: any, res: any, next: any) => { fn(req, res, next).catch(next); };

export const executorRouter = Router();
executorRouter.use(requireToken);

const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

executorRouter.get("/", (_req, res) =>
  res.json(query("SELECT id,task_id,project_id,group_id,status,base_commit,tip_commit,diff_hash,created_at,updated_at,expires_at FROM executions ORDER BY created_at DESC")));

executorRouter.get("/targets", (_req, res) => res.json({ allowCli: config.allowCli, requireReview: config.requireReview, targets: TARGETS.map(t => ({ id: t.id, label: t.label, kind: t.kind })) }));

executorRouter.get("/:id", (req, res) => {
  const rows = query("SELECT * FROM executions WHERE id=?", [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: "Execution not found." });
  res.json(rows[0]);
});

executorRouter.post("/", ah(async (req, res) => {
  const body = z.object({ approvalId: z.string().min(1) }).parse(req.body);
  try { res.status(201).json(await createExecution(body.approvalId)); }
  catch (e) { res.status(400).json({ error: errorOf(e) }); }
}));

executorRouter.post("/:id/package", ah(async (req, res) => {
  try { res.json(await submitPackage(req.params.id!, req.body)); }
  catch (e) { res.status(400).json({ error: errorOf(e) }); }
}));

executorRouter.post("/:id/capture", ah(async (req, res) => {
  try { res.json(await captureExecution(req.params.id!)); }
  catch (e) { res.status(400).json({ error: errorOf(e) }); }
}));

executorRouter.post("/:id/apply", ah(async (req, res) => {
  try { res.json(await applyExecution(req.params.id!, typeof req.body?.confirmDiffHash === "string" ? req.body.confirmDiffHash : undefined)); }
  catch (e) { res.status(400).json({ error: errorOf(e) }); }
}));

executorRouter.post("/:id/discard", ah(async (req, res) => {
  try { res.json(await discardExecution(req.params.id!)); }
  catch (e) { res.status(400).json({ error: errorOf(e) }); }
}));

// ---- Orchestration: hand the work to an agent, collect, cross-review ----
executorRouter.post("/:id/dispatch", (req, res) => {
  const body = z.object({ target: z.string().min(1), chain: z.array(z.string()).max(3).optional(), autoCapture: z.boolean().optional(), reviewProvider: z.string().optional(), fixWith: z.string().optional(), maxRounds: z.number().int().min(1).max(3).optional() }).parse(req.body);
  try { res.status(202).json(startDispatch(req.params.id!, body.target, { chain: body.chain, autoCapture: body.autoCapture, reviewProvider: body.reviewProvider, fixWith: body.fixWith, maxRounds: body.maxRounds })); }
  catch (e) { res.status(400).json({ error: errorOf(e) }); }
});
executorRouter.post("/fanout", ah(async (req, res) => {
  const body = z.object({ approvalId: z.string().min(1), targets: z.array(z.string()).min(1).max(4), chain: z.array(z.string()).max(3).optional(), autoCapture: z.boolean().optional(), reviewProvider: z.string().optional() }).parse(req.body);
  try { res.status(202).json(await fanOut(body.approvalId, body.targets, body)); } catch (e) { res.status(400).json({ error: errorOf(e) }); }
}));
executorRouter.post("/:id/revise", (req, res) => {
  const body = z.object({ target: z.string().min(1), reviewProvider: z.string().optional(), maxRounds: z.number().int().min(1).max(3).optional() }).parse(req.body);
  try { res.status(202).json(startRevise(req.params.id!, body.target, body)); } catch (e) { res.status(400).json({ error: errorOf(e) }); }
});
executorRouter.post("/:id/split", (req, res) => {
  const body = z.object({ assignments: z.array(z.object({ target: z.string().min(1), files: z.array(z.string().min(1)).min(1).max(200) })).min(2).max(4), autoCapture: z.boolean().optional(), reviewProvider: z.string().optional(), fixWith: z.string().optional(), maxRounds: z.number().int().min(1).max(3).optional() }).parse(req.body);
  try { res.status(202).json(startSplit(req.params.id!, body.assignments, body)); } catch (e) { res.status(400).json({ error: errorOf(e) }); }
});
executorRouter.get("/:id/dispatches", (req, res) => res.json(listDispatches(req.params.id!)));
executorRouter.get("/:id/workorder", (req, res) => {
  try { res.json({ markdown: buildWorkOrder(req.params.id!) }); } catch (e) { res.status(400).json({ error: errorOf(e) }); }
});
executorRouter.post("/:id/review", ah(async (req, res) => {
  const body = z.object({ providerId: z.string().min(1) }).parse(req.body);
  try { res.json(await reviewExecution(req.params.id!, body.providerId)); } catch (e) { res.status(400).json({ error: errorOf(e) }); }
}));
executorRouter.get("/:id/reviews", (req, res) => res.json(listReviews(req.params.id!)));
// What the agent said while working in this worktree (needs the chat hub; matches sessions by working directory).
executorRouter.get("/:id/transcripts", (req, res) => {
  const row = query<{ worktree_path: string | null }>("SELECT worktree_path FROM executions WHERE id=?", [req.params.id])[0];
  if (!row) return res.status(404).json({ error: "Execution not found." });
  if (!chatHubEnabled()) return res.json({ enabled: false, sessions: [] });
  res.json({ enabled: true, sessions: row.worktree_path ? listSessions({ cwd: row.worktree_path }) : [] });
});
