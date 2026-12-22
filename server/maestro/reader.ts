import fs from "node:fs";
import path from "node:path";
import { isPathInside } from "../security.js";
import { config } from "../config.js";

// Roots are resolved too, otherwise /var vs /private/var (macOS) rejects valid paths.
const safeReal = (p: string) => { try { return fs.realpathSync(p); } catch { return p; } };

const MAX_BYTES = 256 * 1024;

export function readActiveSession(stateDir: string): { text: string; mtime: string } {
  const file = path.join(stateDir, "state", "active-session.md");
  const real = fs.realpathSync(file); // resolve symlinks BEFORE the containment check
  if (!config.maestroAllowedRoots.some(r => isPathInside(safeReal(r), real))) {
    throw new Error("Maestro state outside allowed roots.");
  }
  const st = fs.statSync(real);
  if (st.size > MAX_BYTES) throw new Error("Maestro state file too large.");
  return { text: fs.readFileSync(real, "utf8"), mtime: st.mtime.toISOString() };
}