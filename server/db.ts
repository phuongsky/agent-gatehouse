import fs from "node:fs";
import path from "node:path";
import initSqlJs, { type Database } from "sql.js";
import { config } from "./config.js";

let db: Database;
const dbPath = path.join(config.dataDir, "hacc.sqlite");

export async function initDb() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const SQL = await initSqlJs({
    locateFile: file => path.join(process.cwd(), "node_modules", "sql.js", "dist", file)
  });
  db = fs.existsSync(dbPath) ? new SQL.Database(fs.readFileSync(dbPath)) : new SQL.Database();
  const migrations: string[] = [
    fs.readFileSync(path.resolve("server/schema.sql"), "utf8"),
    fs.readFileSync(path.resolve("server/migrations/002-v0.2.sql"), "utf8"),
    /* v3 */ fs.readFileSync(path.resolve("server/migrations/003-v0.2.2.sql"), "utf8"),
    /* v4 */ fs.readFileSync(path.resolve("server/migrations/004-v0.2.3.sql"), "utf8"),
    /* v5 */ fs.readFileSync(path.resolve("server/migrations/005-v0.4.sql"), "utf8"),
    /* v6 */ fs.readFileSync(path.resolve("server/migrations/006-v0.4.1.sql"), "utf8"),
    /* v7 */ fs.readFileSync(path.resolve("server/migrations/007-v0.5.sql"), "utf8"),
    /* v8 */ fs.readFileSync(path.resolve("server/migrations/008-v0.5.1.sql"), "utf8"),
    /* v9 */ fs.readFileSync(path.resolve("server/migrations/009-skills.sql"), "utf8"),
  ];
  const current = Number(query<{ user_version: number }>("PRAGMA user_version")[0]?.user_version ?? 0);
  for (let v = current; v < migrations.length; v++) {
    db.run("BEGIN");
    try {
      db.run(migrations[v]!);
      db.run(`PRAGMA user_version = ${v + 1}`);
      db.run("COMMIT");
    } catch (e) { db.run("ROLLBACK"); throw e; }
  }
  persist();
}

export function query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params as never[]);
    const rows: T[] = [];
    while (stmt.step()) rows.push(stmt.getAsObject() as T);
    return rows;
  } finally { stmt.free(); }
}

export function run(sql: string, params: unknown[] = []) {
  db.run(sql, params as never[]);
  persist();
}

/** Like run(), but returns the number of changed rows (used for compare-and-set transitions). */
export function runCount(sql: string, params: unknown[] = []): number {
  db.run(sql, params as never[]);
  const n = db.getRowsModified();
  persist();
  return n;
}

export function persist() {
  if (!db) return;
  fs.writeFileSync(dbPath, Buffer.from(db.export()));
}
