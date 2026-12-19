import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-orch-"));
process.env.HACC_DATA_DIR = dataDir;
const { initDb } = await import("./db.js");
const { createTask, createApproval } = await import("./orchestrator.js");

describe("createApproval planHash", () => {
  it("hashes the plan together with the sorted file list", async () => {
    await initDb();
    const taskId = createTask("t", "request text long enough");
    const { planHash } = createApproval(taskId, "plan text", ["b.txt", "a.txt"]);
    const expected = createHash("sha256")
      .update("plan text" + "\0" + JSON.stringify(["a.txt", "b.txt"])).digest("hex");
    expect(planHash).toBe(expected);
  });
});