import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-mstore-"));
process.env.HACC_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-mstore-data-"));
process.env.HACC_MAESTRO_STATE_DIR = stateDir;
process.env.HACC_ALLOWED_MAESTRO_ROOTS = stateDir;
const { initDb, query } = await import("../db.js");
const { captureSnapshot } = await import("./store.js");

const stateFile = path.join(stateDir, "state", "active-session.md");

beforeAll(async () => { await initDb(); });

describe("maestro snapshot store", () => {
  it("captures a fresh state file as an unknown-status snapshot", () => {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, "# live session");
    expect(captureSnapshot(stateDir)).toBe("captured");
    const rows = query<any>("SELECT * FROM maestro_snapshots WHERE session_ref=?", [path.basename(stateDir)]);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("unknown");
    expect(rows[0].raw_status).toBe("# live session");
    expect(rows[0].source_mtime).toBeTruthy();
  });

  it("does not duplicate a snapshot for an unchanged file", () => {
    expect(captureSnapshot(stateDir)).toBe("duplicate");
    const all = query("SELECT id FROM maestro_snapshots");
    expect(all).toHaveLength(1);
  });

  it("rejects a broken state without throwing or storing", () => {
    fs.writeFileSync(stateFile, "x".repeat(256 * 1024 + 1));
    expect(captureSnapshot(stateDir)).toBe("rejected");
    const all = query("SELECT id FROM maestro_snapshots");
    expect(all).toHaveLength(1);
    const audit = query<any>("SELECT * FROM audit_events WHERE event_type='maestro.snapshot.rejected'");
    expect(audit.length).toBeGreaterThan(0);
  });
});