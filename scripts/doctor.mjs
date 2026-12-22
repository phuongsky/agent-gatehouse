// Preflight checks with actionable messages. Usage: node scripts/doctor.mjs [--deps]
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const needDeps = process.argv.includes("--deps");
const problems = [];
const ok = m => console.log(`  ok  ${m}`);
const bad = (m, fix) => { problems.push(`${m}\n      -> ${fix}`); console.log(`  !!  ${m}`); };

const major = Number(process.versions.node.split(".")[0]);
const minor = Number(process.versions.node.split(".")[1]);
if (major > 20 || (major === 20 && minor >= 11)) ok(`Node ${process.versions.node}`);
else bad(`Node ${process.versions.node} is too old (need >= 20.11)`, "install Node 20 LTS or newer from https://nodejs.org");

const git = spawnSync("git", ["--version"], { encoding: "utf8", shell: false });
if (git.status === 0) ok(git.stdout.trim());
else bad("git not found (needed for the controlled executor)", "install Git and reopen the terminal");

const bin = path.resolve("node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");
if (fs.existsSync(bin)) ok("dependencies installed");
else if (needDeps) bad("dependencies are not installed (this is why 'tsc is not recognized')", "run: npm install");

// On Windows a running dev server keeps esbuild.exe open, so npm cannot delete/replace it (EPERM).
const esbuild = path.resolve("node_modules", "@esbuild", "win32-x64", "esbuild.exe");
if (process.platform === "win32" && fs.existsSync(esbuild)) {
  try { fs.closeSync(fs.openSync(esbuild, "r+")); ok("esbuild.exe is not locked"); }
  catch { bad("node_modules\\@esbuild\\win32-x64\\esbuild.exe is locked by another process (EPERM)",
    "stop 'npm run dev' (Ctrl+C), close editors/terminals using this folder, run: taskkill /F /IM esbuild.exe /IM node.exe  then retry. If it persists, exclude the project folder from antivirus."); }
}

if (problems.length) {
  console.error("\nSetup problems:\n" + problems.map(p => ` - ${p}`).join("\n"));
  process.exit(1);
}
console.log("\nAll checks passed.");
