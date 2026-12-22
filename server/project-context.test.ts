import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildProjectContext } from "./project-context.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-ctx-"));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-ctx-out-"));
fs.mkdirSync(path.join(root, "src"));
fs.mkdirSync(path.join(root, "node_modules"));
fs.writeFileSync(path.join(root, "README.md"), "# Demo project");
fs.writeFileSync(path.join(root, "src", "login.ts"), "export const login = 1;");
fs.writeFileSync(path.join(root, ".env"), "SECRET=abc");
fs.writeFileSync(path.join(root, "node_modules", "x.js"), "x");
fs.writeFileSync(path.join(root, "big.txt"), "a".repeat(50_000));
fs.writeFileSync(path.join(root, "bin.dat"), Buffer.from([1, 0, 2]));
fs.writeFileSync(path.join(outside, "secret.txt"), "TOPSECRET");
try { fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "link.txt")); } catch { /* no symlink rights */ }

describe("project context", () => {
  it("includes tree, README and requested files; hides secrets and vendor dirs", () => {
    const c = buildProjectContext(root, ["src/login.ts", ".env"]);
    expect(c.included).toEqual(["README.md", "src/login.ts"]);
    expect(c.text).toContain("src/login.ts");
    expect(c.text).toContain("export const login");
    expect(c.text).not.toContain("SECRET=abc");
    expect(c.text).not.toContain("node_modules");
    expect(c.skipped.find(s => s.path === ".env")?.reason).toMatch(/protected/);
  });
  it("skips oversized, binary, traversal and symlinked files", () => {
    const c = buildProjectContext(root, ["big.txt", "bin.dat", "../x", "link.txt"]);
    const reasons = Object.fromEntries(c.skipped.map(s => [s.path, s.reason]));
    expect(reasons["big.txt"]).toMatch(/larger/);
    expect(reasons["bin.dat"]).toMatch(/binary/);
    expect(reasons["../x"]).toMatch(/invalid/);
    expect(c.text).not.toContain("TOPSECRET");
  });
});
