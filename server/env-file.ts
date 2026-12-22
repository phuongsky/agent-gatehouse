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
  else { if (lines.length && lines[lines.length - 1] === "") lines.pop(); lines.push(line); }
  const out = lines.join(eol) + eol;
  try {
    const tmp = `${file}.tmp-${process.pid}`;
    try { fs.writeFileSync(tmp, out); fs.renameSync(tmp, file); }
    catch { fs.rmSync(tmp, { force: true }); fs.writeFileSync(file, out); }   // rename can fail if an editor has the file open
    return true;
  } catch { return false; }
}
