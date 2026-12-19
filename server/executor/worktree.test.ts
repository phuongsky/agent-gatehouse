import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { git } from "./git.js";
import { applyApproved, capture, createWorktree, discard, headCommit } from "./worktree.js";

let repo = "", data = "", base = "";

beforeEach(async () => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), "acc-repo-"));
  data = fs.mkdtempSync(path.join(os.tmpdir(), "acc-data-"));
  await git(repo, ["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  await git(repo, ["add", "-A"]);
  await git(repo, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]);
  base = await headCommit(repo);
});
afterEach(() => { fs.rmSync(repo, { recursive: true, force: true }); fs.rmSync(data, { recursive: true, force: true }); });

describe("controlled executor core", () => {
  it("captures a scoped change and applies it only after verification", async () => {
    const wt = await createWorktree(repo, data, "e1", base);
    fs.writeFileSync(path.join(wt, "a.txt"), "two\n");
    fs.writeFileSync(path.join(wt, "b.txt"), "new\n");
    expect(fs.readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("one\n"); // main tree untouched
    const c = await capture(wt, base, ["a.txt", "b.txt"]);
    expect(c.files.sort()).toEqual(["a.txt", "b.txt"]);
    expect(fs.readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("one\n"); // still untouched
    await applyApproved(repo, "e1", base, c.tip, c.diffHash);
    expect(fs.readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("two\n");
    expect(fs.existsSync(path.join(repo, "b.txt"))).toBe(true);
  });
  it("rejects files outside the approved scope", async () => {
    const wt = await createWorktree(repo, data, "e2", base);
    fs.writeFileSync(path.join(wt, "evil.txt"), "x");
    await expect(capture(wt, base, ["a.txt"])).rejects.toThrow(/approved scope/);
  });
  it("rejects symlinks", async () => {
    if (process.platform === "win32") return;
    const wt = await createWorktree(repo, data, "e3", base);
    fs.symlinkSync("/etc/passwd", path.join(wt, "link.txt"));
    await expect(capture(wt, base, ["link.txt"])).rejects.toThrow(/Symlink/);
  });
  it("refuses to apply when HEAD moved, tree is dirty, or the hash differs", async () => {
    const wt = await createWorktree(repo, data, "e4", base);
    fs.writeFileSync(path.join(wt, "a.txt"), "two\n");
    const c = await capture(wt, base, ["a.txt"]);
    await expect(applyApproved(repo, "e4", base, c.tip, "bad")).rejects.toThrow(/hash/);
    fs.writeFileSync(path.join(repo, "dirty.txt"), "d");
    await expect(applyApproved(repo, "e4", base, c.tip, c.diffHash)).rejects.toThrow(/not clean/);
    fs.rmSync(path.join(repo, "dirty.txt"));
    fs.writeFileSync(path.join(repo, "c.txt"), "c");
    await git(repo, ["add", "-A"]);
    await git(repo, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "moved"]);
    await expect(applyApproved(repo, "e4", base, c.tip, c.diffHash)).rejects.toThrow(/HEAD moved/);
  });
  it("project git hooks never run", async () => {
    const hook = path.join(repo, ".git", "hooks", "post-checkout");
    fs.writeFileSync(hook, `#!/bin/sh\ntouch "${path.join(os.tmpdir(), "HOOK_RAN_" + path.basename(data))}"\n`, { mode: 0o755 });
    await createWorktree(repo, data, "e5", base);
    expect(fs.existsSync(path.join(os.tmpdir(), "HOOK_RAN_" + path.basename(data)))).toBe(false);
  });
  it("discard removes worktree and branch", async () => {
    await createWorktree(repo, data, "e6", base);
    await discard(repo, data, "e6");
    expect(fs.existsSync(path.join(data, "worktrees", "e6"))).toBe(false);
    expect(await git(repo, ["branch", "--list", "gatehouse/e6"])).toBe("");
  });
});
