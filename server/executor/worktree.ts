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
export type Change = { file: string; status: string };
function validateChanges(raw: string, approved: string[]): string[] { return parseChanges(raw, approved).map(c => c.file); }
function parseChanges(raw: string, approved: string[]): Change[] {
  const parts = raw.split("\0").filter(Boolean);
  const files: Change[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const meta = parts[i]!, file = parts[i + 1]!;
    const [srcMode, dstMode] = meta.slice(1).split(" ");
    if (srcMode === "120000" || dstMode === "120000") throw new Error(`Symlink change rejected: ${file}`);
    if (srcMode === "160000" || dstMode === "160000") throw new Error(`Submodule change rejected: ${file}`);
    assertSafeRelativePath(file);
    if (file.split("/")[0] === ".git" || file.endsWith(".gitmodules")) throw new Error(`Protected path rejected: ${file}`);
    if (!approved.includes(file)) throw new Error(`File not in approved scope: ${file}`);
    files.push({ file, status: meta.slice(1).split(" ")[4] ?? "M" });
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

// ---- side worktrees: let several agents edit different files at the same time, then merge their results ----
/** A scratch copy of `fromWorktree`'s current commit. It is never a candidate for merging itself. */
export async function createSideWorktree(repo: string, dataDir: string, name: string, fromWorktree: string) {
  const dir = path.join(dataDir, "worktrees", name);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const head = (await git(fromWorktree, ["rev-parse", "HEAD"])).trim();
  await git(repo, ["worktree", "add", "--detach", dir, head]);
  return dir;
}
export async function removeSideWorktree(repo: string, dir: string) {
  await git(repo, ["worktree", "remove", "--force", dir]).catch(() => undefined);
}
/** What an agent changed in a side worktree, restricted to the files it was assigned. */
export async function collectChanges(side: string, allowed: string[]): Promise<Change[]> {
  await git(side, ["add", "-A"]);
  const raw = await git(side, ["diff", "--raw", "-z", "--no-renames", "--cached", "HEAD"]);
  return parseChanges(raw, allowed);
}
/** Copy validated changes into the main execution worktree (regular files only, confined to it). */
export function copyChanges(side: string, main: string, changes: Change[]) {
  const root = path.resolve(main);
  for (const c of changes) {
    const dst = path.resolve(root, c.file);
    if (!dst.startsWith(root + path.sep)) throw new Error(`Refusing path outside worktree: ${c.file}`);
    if (c.status === "D") { fs.rmSync(dst, { force: true }); continue; }
    const src = path.join(side, c.file);
    const st = fs.lstatSync(src);
    if (!st.isFile()) throw new Error(`Not a regular file: ${c.file}`);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    fs.chmodSync(dst, st.mode & 0o111 ? 0o755 : 0o644);
  }
}
