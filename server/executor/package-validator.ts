import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { ExecutionPackage } from "./types.js";

export interface PackageLimits { maxOperations: number; maxFileBytes: number }

const SHA = z.string().regex(/^[a-f0-9]{64}$/i);

const OperationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("write_file"), path: z.string().min(1).max(500), content: z.string(), expectedSha256: SHA.optional() }),
  z.object({ kind: z.literal("delete_file"), path: z.string().min(1).max(500), expectedSha256: SHA.optional() }),
  z.object({ kind: z.literal("apply_unified_diff"), path: z.string().min(1).max(500), patch: z.string().min(1) })
]);

const PackageSchema = z.object({
  schemaVersion: z.literal("1"),
  packageId: z.string().uuid(),
  taskId: z.string().min(1).max(100),
  projectId: z.string().min(1).max(100),
  planApprovalId: z.string().min(1).max(100),
  baseCommit: z.string().regex(/^[a-f0-9]{40}$/i),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  summary: z.string().min(1).max(4000),
  operations: z.array(OperationSchema).min(1),
  requestedByAgent: z.string().min(1).max(100)
});

const PROTECTED_NAMES = new Set([".git", "node_modules", "secrets", ".ssh", ".gitmodules", ".npmrc", "id_rsa", "id_ed25519"]);
const PROTECTED_PATTERNS = [/^\.env(\..*)?$/i, /\.(pem|key|pfx|p12)$/i];
const MAX_TTL_MS = 24 * 3_600_000;

/** Normalise to a forward-slash relative path and reject everything that could leave the worktree. */
export function normalizeRelativePath(raw: string): string {
  if (raw.includes("\0")) throw new Error(`Unsafe path: ${JSON.stringify(raw)}`);
  const slashed = raw.replace(/\\/g, "/");
  if (slashed.startsWith("/") || /^[a-zA-Z]:/.test(slashed)) throw new Error(`Absolute path rejected: ${raw}`);
  const normalized = path.posix.normalize(slashed);
  if (normalized === "." || normalized === ".." || normalized.startsWith("../") || normalized.endsWith("/")) throw new Error(`Unsafe path: ${raw}`);
  for (const part of normalized.split("/")) {
    if (/[ .]$/.test(part)) throw new Error(`Path component ends with space or dot: ${raw}`);   // Windows strips these
    if (part.includes(":")) throw new Error(`Colon in path rejected: ${raw}`);                  // NTFS alternate data streams
  }
  return normalized;
}

export function isProtectedPath(normalized: string): boolean {
  const lower = normalized.toLowerCase();
  if (lower.startsWith(".github/workflows/")) return true;   // CI definitions run with repository secrets
  return normalized.split("/").some(part => {
    const p = part.toLowerCase();
    return PROTECTED_NAMES.has(p) || PROTECTED_PATTERNS.some(r => r.test(p));
  });
}

export function validateExecutionPackage(input: unknown, limits: PackageLimits, now = Date.now()): ExecutionPackage {
  const parsed = PackageSchema.parse(input);
  if (Date.parse(parsed.expiresAt) <= now) throw new Error("Execution package has expired.");
  if (Date.parse(parsed.createdAt) > now + 60_000) throw new Error("Execution package createdAt is in the future.");
  if (Date.parse(parsed.expiresAt) > now + MAX_TTL_MS) throw new Error("Execution package expiry is more than 24 hours away.");
  if (parsed.operations.length > limits.maxOperations) throw new Error(`Too many operations (max ${limits.maxOperations}).`);

  const seen = new Set<string>();
  let total = 0;
  const operations = parsed.operations.map(op => {
    const normalized = normalizeRelativePath(op.path);
    const key = normalized.toLowerCase();   // case-insensitive FS (Windows/macOS): "A.txt" and "a.txt" collide
    if (seen.has(key)) throw new Error(`Duplicate operation path: ${normalized}`);
    seen.add(key);
    if (isProtectedPath(normalized)) throw new Error(`Protected path: ${normalized}`);
    if (op.kind === "write_file") {
      const bytes = Buffer.byteLength(op.content, "utf8");
      if (bytes > limits.maxFileBytes) throw new Error(`File too large: ${normalized}`);
      total += bytes;
    }
    return { ...op, path: normalized };
  });
  if (total > Math.min(limits.maxFileBytes * 20, 20_000_000)) throw new Error("Package content exceeds the total size limit.");
  return { ...parsed, operations } as ExecutionPackage;
}

export const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
