// Rename HACC_* settings in .env to AGH_*. Keeps a backup (.env.bak). Run: npm run migrate-env
import fs from "node:fs";
import path from "node:path";
import { migrateEnvText } from "../server/env-file.js";

const file = path.resolve(process.argv[2] ?? ".env");
if (!fs.existsSync(file)) { console.log(`No ${file} found. Nothing to do.`); process.exit(0); }
const before = fs.readFileSync(file, "utf8");
const r = migrateEnvText(before);
if (!r.renamed.length) { console.log(r.kept.length ? `Nothing renamed. Still has old names that already have an AGH_ twin: ${r.kept.join(", ")} (AGH_ wins; you can delete the old lines).` : "Already up to date."); process.exit(0); }
fs.writeFileSync(`${file}.bak`, before);
fs.writeFileSync(file, r.text);
console.log(`Renamed ${r.renamed.length} setting(s) in ${file}: ${r.renamed.join(", ")}\nBackup: ${file}.bak${r.kept.length ? `\nLeft as is (AGH_ twin exists): ${r.kept.join(", ")}` : ""}`);
