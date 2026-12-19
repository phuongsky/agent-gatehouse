import express from "express";
import cors from "cors";
import path from "node:path";
import fs from "node:fs";
import { config } from "./config.js";
import { initDb } from "./db.js";
import { router } from "./routes.js";

await initDb();
const app = express();
app.disable("x-powered-by");
app.use(cors({ origin: ["http://127.0.0.1:5173", `http://127.0.0.1:${config.port}`] }));
app.use(express.json({ limit: "1mb" }));
app.use("/api", router);

const webDist = path.resolve("dist/web");
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get("*", (_req, res) => res.sendFile(path.join(webDist, "index.html")));
}

app.listen(config.port, config.host, () =>
  console.log(`HACC API listening on http://${config.host}:${config.port}`)
);
