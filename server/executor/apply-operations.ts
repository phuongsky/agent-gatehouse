import fs from "node:fs/promises";
import path from "node:path";
import type { FileOperation } from "./types.js";
import { assertNoSymlinkComponents } from "../security.js";
import { sha256 } from "./package-validator.js";

function resolveInside(root: string, rel: string) {
  const base = path.resolve(root);
  const target = path.resolve(base, rel);
  const r = path.relative(base, target);
  if (!r || r.startsWith("..") || path.isAbsolute(r)) throw new Error("Path escapes worktree.");
  return target;
}

async function currentHash(target: string): Promise<string | null> {
  try { return sha256(await fs.readFile(target)); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
}

/** Applies validated operations strictly inside `worktree`. Any failure aborts; the caller discards the worktree. */
export async function applyOperations(worktree: string, operations: FileOperation[]) {
  for (const op of operations) {
    const target = resolveInside(worktree, op.path);
    assertNoSymlinkComponents(worktree, op.path);

    if (op.kind === "apply_unified_diff") {
      throw new Error("apply_unified_diff is not supported yet (needs a vetted patch engine).");
    }
    const existing = await currentHash(target);
    if (op.expectedSha256 && existing !== op.expectedSha256.toLowerCase()) {
      throw new Error(`Content of ${op.path} differs from expectedSha256.`);
    }
    if (op.kind === "write_file") {
      await fs.mkdir(path.dirname(target), { recursive: true });
      assertNoSymlinkComponents(worktree, op.path);   // re-check after mkdir
      await fs.writeFile(target, op.content ?? "", { encoding: "utf8", flag: "w" });
    } else {
      if (existing === null) throw new Error(`Cannot delete missing file: ${op.path}`);
      const st = await fs.lstat(target);
      if (!st.isFile()) throw new Error(`Not a regular file: ${op.path}`);
      await fs.rm(target);
    }
  }
}
