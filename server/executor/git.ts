import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Empty dir used as core.hooksPath so a project's git hooks can never run from HACC. */
const emptyHooks = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-nohooks-"));

const HARDENING = [
  "-c", `core.hooksPath=${emptyHooks}`,
  "-c", "core.fsmonitor=false",
  "-c", "protocol.ext.allow=never",
  // Normalize line endings so diffHash is stable across Windows/Linux
  // (guide §4.5: CRLF and core.autocrlf can skew diffHash).
  "-c", "core.autocrlf=false"
  // NOTE: do NOT force core.symlinks=true. On Windows without Developer Mode,
  // git refuses `worktree add` with "this operation must be run in a work tree".
  // Leaving it unset lets git use its platform default (false on plain Windows).
];

export async function git(cwd: string, args: string[], input?: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const child = spawn("git", [...HARDENING, ...args], {
      cwd, shell: false, windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
      stdio: ["pipe", "pipe", "pipe"]
    });
    let out = "", err = "";
    child.stdout.setEncoding("utf8").on("data", d => out += d);
    child.stderr.setEncoding("utf8").on("data", d => err += d);
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(out) : reject(new Error(`git ${args[0]} failed (${code}): ${err.slice(0, 800)}`)));
    child.stdin.on("error", () => undefined); // git may exit without reading stdin
    if (input) child.stdin.end(input); else child.stdin.end();
  });
}
