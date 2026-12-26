import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, afterEach } from "vitest";
import dotenv from "dotenv";
import { envVar, legacyEnvNames } from "./env.js";
import { setEnvSetting, migrateEnvText } from "./env-file.js";

const touched: string[] = [];
const setEnv = (k: string, v: string | undefined) => { touched.push(k); if (v === undefined) delete process.env[k]; else process.env[k] = v; };
afterEach(() => { for (const k of touched.splice(0)) delete process.env[k]; });

describe("envVar", () => {
  it("reads AGH_ first and falls back to the old HACC_ name", () => {
    setEnv("HACC_ZZ_ONLY_OLD", "old"); expect(envVar("ZZ_ONLY_OLD")).toBe("old");
    setEnv("AGH_ZZ_BOTH", "new"); setEnv("HACC_ZZ_BOTH", "old"); expect(envVar("ZZ_BOTH")).toBe("new");
    setEnv("AGH_ZZ_NEW", "n"); expect(envVar("ZZ_NEW")).toBe("n");
    expect(envVar("ZZ_NONE")).toBeUndefined();
  });
  it("treats an empty AGH_ value as unset so it cannot hide an older value", () => {
    setEnv("AGH_ZZ_EMPTY", ""); setEnv("HACC_ZZ_EMPTY", "kept"); expect(envVar("ZZ_EMPTY")).toBe("kept");
  });
  it("lists old names that have no AGH_ twin", () => {
    setEnv("HACC_ZZ_L1", "1"); setEnv("HACC_ZZ_L2", "2"); setEnv("AGH_ZZ_L2", "x");
    const l = legacyEnvNames(); expect(l).toContain("HACC_ZZ_L1"); expect(l).not.toContain("HACC_ZZ_L2");
  });
});

describe("config accepts both prefixes (read at import time)", () => {
  it("old HACC_ names still configure the server; AGH_ wins", async () => {
    const run = async (env: Record<string, string>) => {
      const { execFileSync } = await import("node:child_process");
      const out = execFileSync(process.execPath, ["--import", "tsx", "-e", `import { config } from "./server/config.ts"; console.log(JSON.stringify({ port: config.port, cli: config.allowCli, ex: config.executorLevel, roots: config.allowedProjectRoots }))`],
        { env: { PATH: process.env.PATH!, ...env }, cwd: path.resolve("."), encoding: "utf8" });
      return JSON.parse(out.trim().split("\n").pop()!);
    };
    const old = await run({ HACC_PORT: "5111", HACC_ALLOW_CLI: "true", HACC_EXECUTOR: "worktree", HACC_ALLOWED_PROJECT_ROOTS: os.tmpdir() });
    expect(old).toMatchObject({ port: 5111, cli: true, ex: "worktree" }); expect(old.roots).toEqual([path.resolve(os.tmpdir())]);
    const both = await run({ HACC_PORT: "5111", AGH_PORT: "5222", HACC_EXECUTOR: "apply", AGH_EXECUTOR: "dry-run" });
    expect(both).toMatchObject({ port: 5222, ex: "dry-run" });
    const none = await run({}); expect(none).toMatchObject({ port: 4317, cli: false, ex: "off" });
  }, 60_000);
});

describe(".env helpers", () => {
  const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "agh-env-")), ".env");
  it("setEnvSetting writes AGH_ for a new file, updates an old HACC_ line in place, and prefers an existing AGH_ line", () => {
    const f = tmp();
    expect(setEnvSetting(f, "ALLOWED_PROJECT_ROOTS", "/a")).toBe(true); expect(dotenv.parse(fs.readFileSync(f, "utf8"))).toEqual({ AGH_ALLOWED_PROJECT_ROOTS: "/a" });
    const g = tmp(); fs.writeFileSync(g, "# keep\nHACC_PORT=1\nHACC_ALLOWED_PROJECT_ROOTS=/old\n");
    setEnvSetting(g, "ALLOWED_PROJECT_ROOTS", "/new");
    expect(fs.readFileSync(g, "utf8")).toBe("# keep\nHACC_PORT=1\nHACC_ALLOWED_PROJECT_ROOTS=/new\n");
    const h = tmp(); fs.writeFileSync(h, "HACC_ALLOWED_PROJECT_ROOTS=/old\nAGH_ALLOWED_PROJECT_ROOTS=/mid\n");
    setEnvSetting(h, "ALLOWED_PROJECT_ROOTS", "/new"); expect(dotenv.parse(fs.readFileSync(h, "utf8"))).toMatchObject({ AGH_ALLOWED_PROJECT_ROOTS: "/new", HACC_ALLOWED_PROJECT_ROOTS: "/old" });
  });
  it("migrateEnvText renames keys only, keeps values/comments/line endings, skips keys that already have an AGH_ twin", () => {
    const src = "# HACC_PORT is documented here\r\nHACC_PORT=4317\r\nexport HACC_EXECUTOR=worktree\r\n  HACC_DATA_DIR = './d'\r\nHACC_ALLOW_CLI=true\r\nAGH_ALLOW_CLI=false\r\nOTHER=HACC_X\r\n";
    const r = migrateEnvText(src);
    expect(r.text).toBe("# HACC_PORT is documented here\r\nAGH_PORT=4317\r\nexport AGH_EXECUTOR=worktree\r\n  AGH_DATA_DIR = './d'\r\nHACC_ALLOW_CLI=true\r\nAGH_ALLOW_CLI=false\r\nOTHER=HACC_X\r\n");
    expect(r.renamed).toEqual(["HACC_PORT", "HACC_EXECUTOR", "HACC_DATA_DIR"]); expect(r.kept).toEqual(["HACC_ALLOW_CLI"]);
    expect(migrateEnvText(r.text).renamed).toEqual([]);
  });
});
