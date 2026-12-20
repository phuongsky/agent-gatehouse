import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

// Separate process file: config must load with an EMPTY allowlist from the start.
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-maestro-deny-"));
process.env.HACC_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-maestro-deny-data-"));
process.env.HACC_MAESTRO_STATE_DIR = stateDir;
process.env.HACC_ALLOWED_MAESTRO_ROOTS = "";
const { readActiveSession } = await import("./reader.js");
const { config } = await import("../config.js");

it("rejects everything when no roots are allowed", () => {
  expect(config.maestroAllowedRoots).toEqual([]);
  fs.mkdirSync(path.join(stateDir, "state"), { recursive: true });
  fs.writeFileSync(path.join(stateDir, "state", "active-session.md"), "again");
  expect(() => readActiveSession(stateDir)).toThrow(/outside allowed roots/i);
});