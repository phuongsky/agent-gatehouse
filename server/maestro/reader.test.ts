import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-maestro-state-"));
const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-maestro-outside-"));
process.env.HACC_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-maestro-data-"));
process.env.HACC_MAESTRO_STATE_DIR = stateDir;
process.env.HACC_ALLOWED_MAESTRO_ROOTS = [stateDir, outsideDir].join(";");
const { readActiveSession } = await import("./reader.js");

describe("maestro reader guards", () => {
  it("reads a state file inside allowed roots", () => {
    fs.mkdirSync(path.join(stateDir, "state"), { recursive: true });
    fs.writeFileSync(path.join(stateDir, "state", "active-session.md"), "# session one");
    const result = readActiveSession(stateDir);
    expect(result.text).toBe("# session one");
    expect(result.mtime).toBeTruthy();
  });

  it("rejects files larger than 256 KB", () => {
    fs.writeFileSync(path.join(stateDir, "state", "active-session.md"), "x".repeat(256 * 1024 + 1));
    expect(() => readActiveSession(stateDir)).toThrow(/too large/i);
  });

  it("rejects a missing state file", () => {
    fs.rmSync(path.join(stateDir, "state", "active-session.md"), { force: true });
    expect(() => readActiveSession(stateDir)).toThrow();
  });

  it("rejects symlinks escaping allowed roots", (ctx) => {
    const target = path.join(outsideDir, "secret.md");
    fs.writeFileSync(target, "secret");
    const link = path.join(stateDir, "state", "active-session.md");
    try {
      fs.symlinkSync(target, link, "file");
    } catch {
      ctx.skip(); // Windows without Developer Mode cannot create symlinks
      return;
    }
    expect(() => readActiveSession(stateDir)).toThrow(/outside allowed roots/i);
  });
});