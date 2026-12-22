// One-command update: pull latest code, reinstall deps, rebuild, repackage the IDE extension.
// Usage: npm run update
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const isWin = process.platform === "win32";
// Fixed commands only (no user input), so running through the shell is safe and needed for npm.cmd on Windows.
const sh = (cmd, opts = {}) => spawnSync(cmd, { stdio: "inherit", shell: true, ...opts });
const out = cmd => spawnSync(cmd, { encoding: "utf8", shell: true }).stdout?.trim() ?? "";
const step = (n, t) => console.log(`\n[${n}] ${t}`);
const fail = msg => { console.error(`\nUpdate stopped: ${msg}`); process.exit(1); };

if (!fs.existsSync(".git")) fail("this folder is not a git clone. Clone https://github.com/phuongsky/agent-gatehouse once, then run 'npm run update' inside it.");

step(1, "Checking for local changes");
if (out("git status --porcelain")) fail("you have uncommitted changes. Commit or stash them first (git stash), then retry.");

step(2, "Pulling the latest code");
const before = out("git rev-parse HEAD");
if (sh("git pull --ff-only").status !== 0) fail("git pull failed (local commits diverge from origin?). Resolve with git, then retry.");
const after = out("git rev-parse HEAD");
console.log(before === after ? "Already up to date." : `Updated ${before.slice(0, 7)} -> ${after.slice(0, 7)}`);

step(3, "Pre-flight checks");
if (sh("node scripts/doctor.mjs").status !== 0) fail("fix the problems above (stop 'npm run dev' first), then run 'npm run update' again.");

step(4, "Installing dependencies, building, packaging the extension");
if (sh("npm run package:ext").status !== 0) fail("build failed, see the messages above.");

const dir = path.join("extensions", "antigravity");
const version = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).version;
const vsix = path.resolve(dir, `agent-gatehouse-${version}.vsix`);
console.log(`\nDone. Extension package: ${vsix}`);
console.log("Next:");
console.log("  1. Restart 'npm run dev' (Ctrl+C, then npm run dev).");
console.log("  2. In Antigravity: Ctrl+Shift+P -> Extensions: Install from VSIX... -> pick the file above, then Developer: Reload Window.");
