import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { git } from "./git.js";
import { assertSafeRelativePath } from "../security.js";

export type Capture = { tip: string; files: string[]; diff: string; diffHash: string };

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const branchOf = (execId: string) => `gatehouse/${execId}`;

export const headCommit = async (repo: string) => (await git(repo, ["rev-parse", "HEAD"])).trim();

/** Create a detached-from-main worktree OUTSIDE the project tree, on its own branch. */
export async function createWorktree(repo: string, dataDir: string, execId: string, baseCommit: string) {
  const dir = path.join(dataDir, "worktrees", execId);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  await git(repo, ["worktree", "add", "-b", branchOf(execId), dir, baseCommit]);
  return dir;
}

/** Parse `git diff --raw -z` and reject anything that is not a plain file inside the approved scope. */
function validateChanges(raw: string, approved: string[]): string[] {
  const parts = raw.split("\0").filter(Boolean);
  const files: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const meta = parts[i]!, file = parts[i + 1]!;
    const [srcMode, dstMode] = meta.slice(1).split(" ");
    if (srcMode === "120000" || dstMode === "120000") throw new Error(`Symlink change rejected: ${file}`);
    if (srcMode === "160000" || dstMode === "160000") throw new Error(`Submodule change rejected: ${file}`);
    assertSafeRelativePath(file);
    if (file.split("/")[0] === ".git" || file.endsWith(".gitmodules")) throw new Error(`Protected path rejected: ${file}`);
    if (!approved.includes(file)) throw new Error(`File not in approved scope: ${file}`);
    files.push(file);
  }
  return files;
}

/** Stage + commit what the agent did, then validate against the approved scope. Never touches the main working tree. */
export async function capture(worktree: string, baseCommit: string, approved: string[], maxBytes = 2_000_000): Promise<Capture> {
  await git(worktree, ["add", "-A"]);
  const dirty = (await git(worktree, ["status", "--porcelain"])).trim();
  if (dirty) {
    await git(worktree, ["-c", "user.name=HACC", "-c", "user.email=hacc@localhost", "commit", "--no-verify", "-m", "HACC execution result"]);
  }
  const tip = (await git(worktree, ["rev-parse", "HEAD"])).trim();
  if (tip === baseCommit) throw new Error("No changes were produced.");
  const raw = await git(worktree, ["diff", "--raw", "-z", "--no-renames", baseCommit, tip]);
  const files = validateChanges(raw, approved);
  const diff = await git(worktree, ["diff", "--binary", "--no-ext-diff", "--no-renames", baseCommit, tip]);
  if (Buffer.byteLength(diff) > maxBytes) throw new Error("Diff exceeds the size limit.");
  return { tip, files, diff, diffHash: sha256(diff) };
}

/** Fast-forward the project to the approved result. Every precondition is re-checked at the moment of use. */
export async function applyApproved(repo: string, execId: string, baseCommit: string, approvedTip: string, approvedDiffHash: string) {
  const branch = branchOf(execId);
  if ((await git(repo, ["status", "--porcelain"])).trim()) throw new Error("Project working tree is not clean.");
  if (await headCommit(repo) !== baseCommit) throw new Error("Project HEAD moved since the plan was approved.");
  const tip = (await git(repo, ["rev-parse", branch])).trim();
  if (tip !== approvedTip) throw new Error("Result changed after approval; a new approval is required.");
  const diff = await git(repo, ["diff", "--binary", "--no-ext-diff", "--no-renames", baseCommit, tip]);
  if (sha256(diff) !== approvedDiffHash) throw new Error("Diff hash mismatch.");
  await git(repo, ["merge", "--ff-only", branch]);
  return tip;
}

export async function discard(repo: string, dataDir: string, execId: string) {
  const dir = path.join(dataDir, "worktrees", execId);
  await git(repo, ["worktree", "remove", "--force", dir]).catch(() => undefined);
  await git(repo, ["branch", "-D", branchOf(execId)]).catch(() => undefined);
}
