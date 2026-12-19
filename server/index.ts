import express from "express";
import cors from "cors";
import path from "node:path";
import fs from "node:fs";
import { config } from "./config.js";
import { initDb } from "./db.js";
import { router } from "./routes.js";
<<<<<<< HEAD

await initDb();
=======
import { getToken, requireToken, writeTokenFile } from "./auth.js";

await initDb();
writeTokenFile();
>>>>>>> ffe4f0a (Initial release: AAGIO MVP 0.2.0)
const app = express();
app.disable("x-powered-by");
app.use(cors({ origin: ["http://127.0.0.1:5173", `http://127.0.0.1:${config.port}`] }));
app.use(express.json({ limit: "1mb" }));
<<<<<<< HEAD
app.use("/api", router);

=======

const allowedHosts = new Set([
  `127.0.0.1:${config.port}`, `localhost:${config.port}`, "127.0.0.1:5173"
]);
app.use((req, res, next) => {
  if (!allowedHosts.has(req.headers.host ?? "")) return res.status(403).json({ error: "Bad host" });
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

>>>>>>> ffe4f0a (Initial release: AAGIO MVP 0.2.0)
const webDist = path.resolve("dist/web");
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get("*", (_req, res) => res.sendFile(path.join(webDist, "index.html")));
}

app.listen(config.port, config.host, () =>
  console.log(`HACC API listening on http://${config.host}:${config.port}`)
);
