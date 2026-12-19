import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Request, Response, NextFunction } from "express";
import { config } from "./config.js";

const token = randomBytes(32).toString("hex");

export const getToken = () => token;

export function writeTokenFile() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(path.join(config.dataDir, "api-token"), token, { mode: 0o600 });
}

export function requireToken(req: Request, res: Response, next: NextFunction) {
  const got = Buffer.from(String(req.headers["x-hacc-token"] ?? ""));
  const want = Buffer.from(token);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    return res.status(401).json({ error: "Token required" });
  }
  next();
}