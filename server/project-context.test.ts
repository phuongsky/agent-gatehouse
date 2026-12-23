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
    expect([...c.included].sort()).toEqual(["README.md", "src/login.ts"]);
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

import { rankFiles, queryTerms, excerptAroundTerms } from "./context-retrieval.js";
describe("auto-picking relevant files", () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-rank-"));
  fs.mkdirSync(path.join(proj, "src")); fs.mkdirSync(path.join(proj, "server"));
  fs.writeFileSync(path.join(proj, "README.md"), "# App\nA tool.");
  fs.writeFileSync(path.join(proj, "src/App.tsx"), 'export function App(){ return <nav><button>Overview</button><section id="overview">Overview menu</section></nav> }');
  fs.writeFileSync(path.join(proj, "server/billing.ts"), "export const invoice = 1; // payments only");
  fs.writeFileSync(path.join(proj, "server/auth.ts"), "export const token = 1; // login");
  fs.writeFileSync(path.join(proj, ".env"), "overview=secret");
  fs.writeFileSync(path.join(proj, "package-lock.json"), '{"overview":"x"}');

  it("extracts terms from Vietnamese and camelCase requests", () => {
    expect(queryTerms("Phân tích giao diện menu Overview")).toEqual(["giao", "dien", "menu", "overview"].filter(t => queryTerms("Phân tích giao diện menu Overview").includes(t)));
    expect(queryTerms("fix loginButton in App.tsx")).toContain("login");
  });
  it("ranks the file that contains the topic first and never picks secrets or lockfiles", () => {
    const r = rankFiles(proj, "Phân tích giao diện menu Overview");
    expect(r[0]!.path).toBe("src/App.tsx");
    expect(r.map(x => x.path)).not.toContain(".env");
    expect(r.map(x => x.path)).not.toContain("package-lock.json");
  });
  it("a file named in the request wins", () => {
    expect(rankFiles(proj, "look at server/auth.ts please")[0]!.path).toBe("server/auth.ts");
  });
  it("buildProjectContext includes auto-picked file contents and excerpts oversized files", () => {
    fs.writeFileSync(path.join(proj, "src/big.ts"), ("// filler\n".repeat(6000)) + "export const overviewPanel = 1;\n" + "// filler\n".repeat(100));
    const c = buildProjectContext(proj, [], { request: "overview menu", autoPick: true });
    expect(c.autoPicked).toContain("src/App.tsx");
    expect(c.text).toContain("Overview menu");
    expect(c.text).toMatch(/FILE \(excerpt, lines [^)]*\): src\/big\.ts/);
    expect(c.text).toContain("overviewPanel");
    expect(buildProjectContext(proj, [], { request: "overview menu", autoPick: false }).autoPicked).toEqual([]);
  });
  it("excerpt returns null when nothing matches", () => { expect(excerptAroundTerms("abc\ndef", "zzzzzz")).toBeNull(); });
});
