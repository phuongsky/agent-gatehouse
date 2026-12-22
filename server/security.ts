import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

export function isPathInside(parent: string, candidate: string) {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function assertProjectAllowed(root: string) {
  const resolved = path.resolve(root);
  if (!config.allowedProjectRoots.length) {
    throw new Error("No project roots configured. Set HACC_ALLOWED_PROJECT_ROOTS in .env.");
  }
  if (!config.allowedProjectRoots.some(p => isPathInside(p, resolved))) {
    throw new Error("Project path is outside HACC_ALLOWED_PROJECT_ROOTS.");
  }
}

export function assertSafeRelativePath(value: string) {
  if (!value || path.isAbsolute(value) || value.split(/[\\/]/).includes("..")) {
    throw new Error("Only safe relative paths are allowed.");
  }
  return value;
}

/** Reject if any existing component of `rel` under `root` is a symlink (prevents writes escaping a worktree). */
export function assertNoSymlinkComponents(root: string, rel: string) {
  let cur = path.resolve(root);
  for (const part of rel.split(/[\\/]/).filter(Boolean)) {
    cur = path.join(cur, part);
    let st: fs.Stats;
    try { st = fs.lstatSync(cur); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return; throw e; }
    if (st.isSymbolicLink()) throw new Error(`Symlink in path is not allowed: ${rel}`);
  }
}
