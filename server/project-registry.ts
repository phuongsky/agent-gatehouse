import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.js";
import { query, run } from "./db.js";
import { isPathInside } from "./security.js";
import { setEnvValue } from "./env-file.js";

const stamp = () => new Date().toISOString();

/** Folders that must never become a project root (everything under them would be readable by agents). */
function assertReasonableRoot(dir: string) {
  const resolved = path.resolve(dir);
  if (path.parse(resolved).root === resolved) throw new Error("Choose a project folder, not a whole drive.");
  if (resolved === path.resolve(os.homedir())) throw new Error("Choose a specific project folder, not your whole home folder.");
}

export interface AddedProject { id: string; name: string; rootPath: string; alreadyRegistered: boolean; savedToEnv: boolean }

/**
 * The folder was chosen by the user in a native dialog on this machine, which is the consent step:
 * allow it for this run and persist it in .env so it survives restarts.
 */
export function addPickedProject(picked: string, envFile = path.resolve(".env")): AddedProject {
  const rootPath = path.resolve(picked);
  if (!fs.existsSync(rootPath) || !fs.statSync(rootPath).isDirectory()) throw new Error("The chosen folder does not exist.");
  assertReasonableRoot(rootPath);

  let savedToEnv = true;
  if (!config.allowedProjectRoots.some(r => isPathInside(r, rootPath))) {
    config.allowedProjectRoots.push(rootPath);
    savedToEnv = setEnvValue(envFile, "HACC_ALLOWED_PROJECT_ROOTS", config.allowedProjectRoots.join(";"));
  }

  const existing = query<{ id: string; name: string }>("SELECT id,name FROM projects WHERE root_path=?", [rootPath])[0];
  if (existing) return { id: existing.id, name: existing.name, rootPath, alreadyRegistered: true, savedToEnv };
  const id = crypto.randomUUID();
  const name = path.basename(rootPath) || rootPath;
  run("INSERT INTO projects(id,name,root_path,default_branch,created_at,updated_at) VALUES(?,?,?,?,?,?)", [id, name, rootPath, null, stamp(), stamp()]);
  return { id, name, rootPath, alreadyRegistered: false, savedToEnv };
}
