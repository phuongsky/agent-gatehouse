import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";
import dotenv from "dotenv";

process.env.HACC_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-reg-"));
delete process.env.HACC_ALLOWED_PROJECT_ROOTS;
const { initDb, query } = await import("./db.js");
const { config } = await import("./config.js");
const { addPickedProject } = await import("./project-registry.js");
const { assertProjectAllowed } = await import("./security.js");

const envFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hacc-reg-env-")), ".env");
const proj = fs.mkdtempSync(path.join(os.tmpdir(), "hacc folder "));
beforeAll(async () => { await initDb(); });

describe("picking a project folder", () => {
  it("is rejected by the allowlist until picked, then allowed and persisted to .env", () => {
    expect(() => assertProjectAllowed(proj)).toThrow(/Add project/);
    const r = addPickedProject(proj, envFile);
    expect(r).toMatchObject({ rootPath: path.resolve(proj), alreadyRegistered: false, savedToEnv: true });
    expect(() => assertProjectAllowed(proj)).not.toThrow();
    expect(dotenv.parse(fs.readFileSync(envFile, "utf8")).HACC_ALLOWED_PROJECT_ROOTS).toBe(path.resolve(proj));
  });
  it("is idempotent and does not duplicate the root", () => {
    const again = addPickedProject(proj, envFile);
    expect(again.alreadyRegistered).toBe(true);
    expect(query("SELECT id FROM projects WHERE root_path=?", [path.resolve(proj)])).toHaveLength(1);
    expect(config.allowedProjectRoots.filter(r => r === path.resolve(proj))).toHaveLength(1);
  });
  it("accepts a sub-folder of an allowed root without touching .env again", () => {
    const sub = path.join(proj, "sub"); fs.mkdirSync(sub);
    const before = fs.readFileSync(envFile, "utf8");
    expect(addPickedProject(sub, envFile).name).toBe("sub");
    expect(fs.readFileSync(envFile, "utf8")).toBe(before);
  });
  it("refuses drive roots, the home folder and missing folders", () => {
    expect(() => addPickedProject(path.parse(proj).root, envFile)).toThrow(/whole drive/);
    expect(() => addPickedProject(os.homedir(), envFile)).toThrow(/home folder/);
    expect(() => addPickedProject(path.join(proj, "nope"), envFile)).toThrow(/does not exist/);
  });
});
