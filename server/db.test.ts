import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-db-"));
process.env.HACC_DATA_DIR = dataDir;
const { initDb, query } = await import("./db.js");

describe("db migrations", () => {
  it("brings a fresh database to user_version 3 with the v0.2 and v0.2.2 columns", async () => {
    await initDb();
    const v = query<{ user_version: number }>("PRAGMA user_version")[0];
    expect(v?.user_version).toBe(8);
    const cols = query<{ name: string }>("SELECT name FROM pragma_table_info('approvals')");
    expect(cols.map(c => c.name)).toContain("kind");
    const tasks = query<{ name: string }>("SELECT name FROM pragma_table_info('tasks')");
    expect(tasks.map(c => c.name)).toContain("maestro_session_ref");
    expect(query("SELECT id FROM executions LIMIT 0")).toBeDefined();
    expect(query("SELECT id FROM maestro_snapshots LIMIT 0")).toBeDefined();
  });
  it("is idempotent on re-init", async () => {
    await initDb();
    const v = query<{ user_version: number }>("PRAGMA user_version")[0];
    expect(v?.user_version).toBe(8);
  });
});