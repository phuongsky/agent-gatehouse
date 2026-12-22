import { describe, it, expect } from "vitest";
import { validateExecutionPackage, normalizeRelativePath } from "./package-validator.js";
import { applyOperations } from "./apply-operations.js";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { randomUUID } from "node:crypto";

const limits = { maxOperations: 5, maxFileBytes: 1000 };
const base = (ops: unknown[]) => ({
  schemaVersion: "1", packageId: randomUUID(), taskId: "t", projectId: "p", planApprovalId: "a",
  baseCommit: "a".repeat(40), createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(), summary: "s", operations: ops, requestedByAgent: "x"
});

describe("execution package", () => {
  it("accepts a normal write and normalises the path", () => {
    const p = validateExecutionPackage(base([{ kind: "write_file", path: "src\\a.ts", content: "x" }]), limits);
    expect(p.operations[0]!.path).toBe("src/a.ts");
  });
  it.each(["../x", "/etc/passwd", "C:/x", ".git/config", ".env", "a/.env.local", ".github/workflows/ci.yml", "k.pem"])("rejects %s", bad => {
    expect(() => validateExecutionPackage(base([{ kind: "write_file", path: bad, content: "x" }]), limits)).toThrow();
  });
  it("rejects case-insensitive duplicates, oversize files and expiry", () => {
    expect(() => validateExecutionPackage(base([{ kind: "write_file", path: "A.txt", content: "x" }, { kind: "write_file", path: "a.txt", content: "y" }]), limits)).toThrow(/Duplicate/);
    expect(() => validateExecutionPackage(base([{ kind: "write_file", path: "a", content: "x".repeat(2000) }]), limits)).toThrow(/large/);
    expect(() => validateExecutionPackage({ ...base([{ kind: "write_file", path: "a", content: "x" }]), expiresAt: new Date(Date.now() - 1000).toISOString() }, limits)).toThrow(/expired/);
  });
  it("normalizeRelativePath rejects traversal", () => {
    expect(() => normalizeRelativePath("a/../../b")).toThrow();
  });
  it("applyOperations refuses to write through a symlink and enforces expectedSha256", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-ops-"));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-out-"));
    try { fs.symlinkSync(outside, path.join(root, "link"), "dir"); } catch { return; } // no symlink permission (Windows)
    await expect(applyOperations(root, [{ kind: "write_file", path: "link/x.txt", content: "no" }])).rejects.toThrow(/Symlink/);
    expect(fs.existsSync(path.join(outside, "x.txt"))).toBe(false);
    fs.writeFileSync(path.join(root, "f.txt"), "one");
    await expect(applyOperations(root, [{ kind: "write_file", path: "f.txt", content: "two", expectedSha256: "0".repeat(64) }])).rejects.toThrow(/expectedSha256/);
  });
});
