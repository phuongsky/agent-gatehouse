import fs from "node:fs";

/** Format a value so dotenv reads it back unchanged (backslashes in Windows paths must not be expanded). */
export function formatEnvValue(value: string): string | null {
  if (/[\r\n]/.test(value)) return null;
  const risky = /(^\s|\s$)|\s#|["']/.test(value);
  if (!risky) return value;
  if (!value.includes("'")) return `'${value}'`;      // single quotes: no escape processing in dotenv
  return null;                                         // cannot be represented safely
}

/** Set KEY=value in an .env file, preserving every other line and the file's line endings. Returns false if it could not be written. */
export function setEnvValue(file: string, key: string, value: string): boolean {
  const formatted = formatEnvValue(value);
  if (formatted === null) return false;
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") return false; }
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text === "" ? [] : text.split(/\r?\n/);
  const re = new RegExp(`^\\s*(export\\s+)?${key}\\s*=`);
  const idx = lines.findIndex(l => re.test(l));
  const line = `${key}=${formatted}`;
  if (idx >= 0) lines[idx] = line;
  else lines.push(line);
  while (lines.length && lines[lines.length - 1] === "") lines.pop(); // exactly one trailing newline, however many rewrites
  const out = lines.join(eol) + eol;
  try {
    const tmp = `${file}.tmp-${process.pid}`;
    try { fs.writeFileSync(tmp, out); fs.renameSync(tmp, file); }
    catch { fs.rmSync(tmp, { force: true }); fs.writeFileSync(file, out); }   // rename can fail if an editor has the file open
    return true;
  } catch { return false; }
}

/** Set an AGH_* setting. If the file only has the older HACC_* line for it, that line is updated in place so the file stays consistent. */
export function setEnvSetting(file: string, name: string, value: string): boolean {
  let text = ""; try { text = fs.readFileSync(file, "utf8"); } catch { /* missing file: write a new one */ }
  const has = (k: string) => new RegExp(`^\\s*(export\\s+)?${k}\\s*=`, "m").test(text);
  return setEnvValue(file, !has(`AGH_${name}`) && has(`HACC_${name}`) ? `HACC_${name}` : `AGH_${name}`, value);
}

/** Rename HACC_* keys to AGH_* in .env text. A key whose AGH_* twin already exists is left alone (AGH_* wins anyway). Comments and values are untouched. */
export function migrateEnvText(text: string): { text: string; renamed: string[]; kept: string[] } {
  const keys = (re: RegExp) => new Set([...text.matchAll(re)].map(m => m[1]!));
  const existing = keys(/^\s*(?:export\s+)?AGH_([A-Z0-9_]+)\s*=/gm);
  const renamed: string[] = []; const kept: string[] = [];
  const out = text.replace(/^(\s*(?:export\s+)?)HACC_([A-Z0-9_]+)(\s*=)/gm, (all, pre: string, name: string, eq: string) => {
    if (existing.has(name)) { kept.push(`HACC_${name}`); return all; }
    renamed.push(`HACC_${name}`); return `${pre}AGH_${name}${eq}`;
  });
  return { text: out, renamed, kept };
}
