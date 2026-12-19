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
<<<<<<< HEAD
  const schema = fs.readFileSync(path.resolve("server/schema.sql"), "utf8");
  db.run(schema);
=======
  const migrations: string[] = [
    fs.readFileSync(path.resolve("server/schema.sql"), "utf8"),
    fs.readFileSync(path.resolve("server/migrations/002-v0.2.sql"), "utf8"),
  ];
  const current = Number(query<{ user_version: number }>("PRAGMA user_version")[0]?.user_version ?? 0);
  for (let v = current; v < migrations.length; v++) {
    db.run("BEGIN");
    db.run(migrations[v]!);
    db.run(`PRAGMA user_version = ${v + 1}`);
    db.run("COMMIT");
  }
>>>>>>> ffe4f0a (Initial release: AAGIO MVP 0.2.0)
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

export function persist() {
  if (!db) return;
  fs.writeFileSync(dbPath, Buffer.from(db.export()));
}
