import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

process.env.HACC_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-gate-"));
process.env.HACC_REQUIRE_REVIEW = "passing";
const { initDb, run } = await import("../db.js");
const { decideApproval } = await import("../orchestrator.js");
const t = new Date().toISOString();

function diffApproval(id: string, hash: string) {
  run("INSERT INTO approvals(id,task_id,plan_hash,scope_json,status,created_at,kind) VALUES(?,?,?,?,?,?,?)", [id, "t", hash, JSON.stringify({ files: ["a"], mode: "diff" }), "pending", t, "diff"]);
  run(`INSERT INTO executions(id,task_id,project_id,plan_approval_id,base_commit,scope_json,status,diff_hash,diff_approval_id,created_at,updated_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, [`e-${id}`, "t", "p", `plan-${id}`, "b", "{}", "captured", hash, id, t, t, t]);
}
const review = (id: string, hash: string, verdict: string, at: string) =>
  run("INSERT INTO reviews(id,execution_id,diff_hash,provider_id,verdict,text,created_at) VALUES(?,?,?,?,?,?,?)", [`r-${id}-${at}`, `e-${id}`, hash, "x", verdict, "t", at]);

describe("HACC_REQUIRE_REVIEW=passing", () => {
  it("blocks without review, blocks on CHANGES/BLOCK, allows after the newest review says APPROVE", async () => {
    await initDb();
    diffApproval("d1", "h1");
    expect(() => decideApproval("d1", true, "h1")).toThrow(/cross-review/);
    review("d1", "h1", "changes", "2026-01-01T00:00:00.000Z");
    expect(() => decideApproval("d1", true, "h1")).toThrow(/CHANGES/);
    review("d1", "h1", "approve", "2026-01-01T00:00:01.000Z");
    expect(decideApproval("d1", true, "h1")).toBeTruthy();
  });
  it("a review of a different diff does not count, and rejecting is never blocked", async () => {
    diffApproval("d2", "h2");
    review("d2", "OTHER", "approve", "2026-01-02T00:00:00.000Z");
    expect(() => decideApproval("d2", true, "h2")).toThrow(/cross-review/);
    expect(decideApproval("d2", false)).toBeTruthy();
  });
});
