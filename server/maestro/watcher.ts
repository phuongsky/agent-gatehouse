import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { captureSnapshot } from "./store.js";

export function startMaestroWatcher(): () => void {
  const stateDir = config.maestroStateDir;
  const watchDir = path.join(stateDir, "state");
  if (!fs.existsSync(watchDir)) fs.mkdirSync(watchDir, { recursive: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const trigger = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; captureSnapshot(stateDir); }, 300);
  };
  const watcher = fs.watch(watchDir, { persistent: false }, trigger);
  const rescan = setInterval(() => captureSnapshot(stateDir), 5 * 60 * 1000);
  captureSnapshot(stateDir); // initial capture
  return () => { watcher.close(); clearInterval(rescan); if (timer) clearTimeout(timer); };
}