import express from "express";
import cors from "cors";
import path from "node:path";
import fs from "node:fs";
import { config } from "./config.js";
import { legacyEnvNames } from "./env.js";
import { initDb } from "./db.js";
import { router } from "./routes.js";
import { getToken, requireToken, writeTokenFile } from "./auth.js";
import { isCrossSiteRequest } from "./security.js";
import { failOrphanDispatches } from "./dispatch/dispatch.js";

await initDb();
failOrphanDispatches();
writeTokenFile();
const app = express();
app.disable("x-powered-by");
app.use(cors({ origin: ["http://127.0.0.1:5173", `http://127.0.0.1:${config.port}`] }));
app.use(express.json({ limit: "1mb" }));

const allowedHosts = new Set([
  `127.0.0.1:${config.port}`, `localhost:${config.port}`, "127.0.0.1:5173"
]);
app.use((req, res, next) => {
  if (!allowedHosts.has(req.headers.host ?? "")) return res.status(403).json({ error: "Bad host" });
  next();
});

app.use("/api", (req, res, next) => {
  if (isCrossSiteRequest(req.headers)) return res.status(403).json({ error: "Cross-site requests are not allowed." });
  next();
});

app.get("/api/session", (_req, res) => res.json({ token: getToken() }));
app.use("/api", (req, _res, next) =>
  req.path === "/health" ? next() : requireToken(req, _res, next));
app.use("/api", router);

if (config.executorLevel !== "off") {
  const { executorRouter } = await import("./executor/routes.js");
  app.use("/api/executions", executorRouter);
  const { expireStale } = await import("./executor/executions.js");
  setInterval(() => { void expireStale().catch(() => undefined); }, 2 * 60 * 1000);
}

if (config.maestroStateDir) {
  const { maestroRouter } = await import("./maestro/routes.js");
  app.use("/api/maestro", maestroRouter);
  const { startMaestroWatcher } = await import("./maestro/watcher.js");
  startMaestroWatcher();
}

// JSON errors for the API (never HTML or stack traces): validation -> 400, everything else -> 400 with the message.
app.use("/api", (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = err instanceof Error ? err.message : String(err);
  const issues = (err as { issues?: Array<{ path: Array<string | number>; message: string }> })?.issues;
  res.status(400).json({ error: issues ? issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ") : message });
});

const webDist = path.resolve("dist/web");
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get("*", (_req, res) => res.sendFile(path.join(webDist, "index.html")));
}

app.listen(config.port, config.host, () => {
  console.log(`HACC API listening on http://${config.host}:${config.port}`);
  const old = legacyEnvNames();
  if (old.length) console.log(`Note: ${old.join(", ")} use the old HACC_ prefix. They still work. To rename them to AGH_, run: npm run migrate-env`);
});
