import { envVar } from "../env.js";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import type { ChatSource } from "./types.js";

export const home = () => envVar("CHAT_HOME") || os.homedir();
/** Opt-in: transcripts are sensitive, so the hub does nothing until the user turns it on. */
export const chatHubEnabled = () => /^(on|true|1)$/i.test(envVar("CHAT_HUB") ?? "");

const EDITORS = ["Code", "Code - Insiders", "VSCodium", "Cursor", "Windsurf", "Antigravity", "Antigravity IDE"];
const CLINE_FAMILY: Array<[ChatSource, string]> = [["cline", "saoudrizwan.claude-dev"], ["roo-code", "rooveterinaryinc.roo-cline"], ["kilo-code", "kilocode.kilo-code"]];

function editorConfigDirs(): string[] {
  const h = home();
  const appData = envVar("CHAT_APPDATA");
  if (appData) return [appData];
  if (process.platform === "win32") return [process.env.APPDATA ?? path.join(h, "AppData", "Roaming")];
  if (process.platform === "darwin") return [path.join(h, "Library", "Application Support")];
  return [process.env.XDG_CONFIG_HOME ?? path.join(h, ".config")];
}

export interface RootInfo { source: ChatSource; path: string; origin?: string; exists: boolean }
export function chatRoots(): RootInfo[] {
  const h = home();
  const list: Array<Omit<RootInfo, "exists">> = [
    { source: "claude-code", path: path.join(h, ".claude", "projects") },
    { source: "codex", path: path.join(h, ".codex", "sessions") },
  ];
  for (const base of editorConfigDirs())
    for (const ed of EDITORS)
      for (const [source, ext] of CLINE_FAMILY)
        list.push({ source, origin: ed, path: path.join(base, ed, "User", "globalStorage", ext, "tasks") });
  for (const d of ["antigravity", "antigravity-ide", "antigravity-cli"])
    list.push({ source: "antigravity", origin: d, path: path.join(h, ".gemini", d, "brain") });
  return list.map(r => ({ ...r, exists: isDir(r.path) }));
}
export function isDir(p: string): boolean { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
