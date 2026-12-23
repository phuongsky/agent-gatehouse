import fs from "node:fs";
import path from "node:path";
import { isProtectedPath } from "./executor/package-validator.js";

/** Deterministic, offline file retrieval: picks the files most related to the request (no model call, no network). */

export const SKIP_DIRS = new Set([".git", "node_modules", "dist", "build", "out", ".next", ".nuxt", "coverage", "__pycache__", ".venv", "venv", "target", ".idea", ".vscode", "data"]);
const TEXT_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".md", ".sql", ".css", ".scss", ".html", ".vue", ".svelte", ".py", ".go", ".rs", ".java", ".kt", ".cs", ".php", ".rb", ".yml", ".yaml", ".toml", ".sh", ".ps1", ".txt"]);
const SKIP_FILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock)$|\.min\.(js|css)$|\.map$/i;
const STOP = new Set(("the and for with that this from into your you are was were will can how what why when where which about please analyze analyse analysis requirement request task " +
  "logic hien thi du lieu luong giao dien phan tich yeu cau hay cho cua nay trong cac mot nhung nhu khong duoc den khi nao sao the nao la va voi de tai theo ve cung nhung can phai giup toi minh ban").split(" "));

export const SCAN = { maxFiles: 1500, maxFileBytes: 300_000, maxTotalBytes: 12_000_000, maxDepth: 10 };

export const stripDiacritics = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");

/** Lower-cased search terms: diacritics removed, camelCase/snake_case split, stop-words and very short tokens dropped. */
export function queryTerms(request: string): string[] {
  const text = stripDiacritics(request).replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  const terms = text.toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length >= 3 && !STOP.has(t));
  return [...new Set(terms)];
}

/** File names written literally in the request (e.g. "App.tsx", "server/routes.ts"). */
export function mentionedFiles(request: string): string[] {
  return [...new Set(request.match(/[\w./\\-]+\.[A-Za-z0-9]{1,5}\b/g) ?? [])].map(s => s.replace(/\\/g, "/").replace(/^\.\//, ""));
}

export function listCandidateFiles(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string, depth: number) => {
    if (out.length >= SCAN.maxFiles || depth > SCAN.maxDepth) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= SCAN.maxFiles) return;
      if (e.isSymbolicLink()) continue;
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join("/");
      if (isProtectedPath(rel)) continue;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) visit(abs, depth + 1); }
      else if (e.isFile() && TEXT_EXT.has(path.extname(e.name).toLowerCase()) && !SKIP_FILES.test(rel)) out.push(rel);
    }
  };
  visit(root, 0);
  return out;
}

export interface Scored { path: string; score: number }

export function rankFiles(root: string, request: string, limit = 8): Scored[] {
  const terms = queryTerms(request);
  const named = mentionedFiles(request).map(f => f.toLowerCase());
  if (!terms.length && !named.length) return [];
  const files = listCandidateFiles(root);
  const docs: Array<{ rel: string; text: string; low: string }> = [];
  let total = 0;
  for (const rel of files) {
    try {
      const abs = path.join(root, rel);
      const st = fs.statSync(abs);
      if (st.size > SCAN.maxFileBytes || total + st.size > SCAN.maxTotalBytes) continue;
      const buf = fs.readFileSync(abs);
      if (buf.includes(0)) continue;
      total += st.size;
      const text = buf.toString("utf8");
      docs.push({ rel, text, low: stripDiacritics(text).toLowerCase() });
    } catch { /* unreadable: skip */ }
  }
  const wantsTests = /\b(test|tests|spec|vitest|jest)\b/i.test(stripDiacritics(request));
  const wantsDocs = /\b(readme|docs?|documentation|tai lieu)\b/i.test(stripDiacritics(request));
  const N = docs.length || 1;
  const df = new Map<string, number>();
  for (const t of terms) df.set(t, docs.filter(d => d.low.includes(t) || stripDiacritics(d.rel).toLowerCase().includes(t)).length);
  const scored: Scored[] = docs.map(d => {
    const relLow = stripDiacritics(d.rel).toLowerCase();
    let score = 0;
    for (const t of terms) {
      const idf = Math.log(1 + N / (1 + (df.get(t) ?? 0)));
      const count = d.low.split(t).length - 1;
      if (count) score += idf * Math.log(1 + count);
      if (relLow.includes(t)) score += idf * 2;                 // a match in the file name/path is a strong signal
    }
    // Tests and prose mention topics more than the code that implements them; prefer implementation files unless asked about tests/docs.
    if (!wantsTests && /(\.|\/)(test|spec)\.[a-z]+$|(^|\/)(__tests__|tests?)\//.test(relLow)) score *= 0.35;
    if (!wantsDocs && /\.(md|txt)$/.test(relLow)) score *= 0.6;
    if (named.some(n => relLow === n || relLow.endsWith("/" + n))) score += 100;   // the user named this file
    return { path: d.rel, score };
  }).filter(s => s.score > 0);
  scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const top = scored[0]?.score ?? 0;
  return scored.filter(s => s.score >= top * 0.25).slice(0, limit);   // drop weak matches relative to the best one
}

/** For files too large to send whole: the lines around matches, merged into windows. */
export function excerptAroundTerms(text: string, request: string, maxBytes = 12_000, radius = 12): { text: string; ranges: string } | null {
  const terms = queryTerms(request);
  if (!terms.length) return null;
  const lines = text.split(/\r?\n/);
  const hit = new Set<number>();
  lines.forEach((l, i) => { const low = stripDiacritics(l).toLowerCase(); if (terms.some(t => low.includes(t))) for (let k = Math.max(0, i - radius); k <= Math.min(lines.length - 1, i + radius); k++) hit.add(k); });
  if (!hit.size) return null;
  const idx = [...hit].sort((a, b) => a - b);
  const parts: string[] = []; const ranges: string[] = [];
  let bytes = 0, start = idx[0]!, prev = idx[0]!;
  const flush = (a: number, b: number): boolean => {
    const chunk = lines.slice(a, b + 1).map((l, i) => `${a + i + 1}: ${l}`).join("\n");
    if (bytes + chunk.length > maxBytes) return false;
    bytes += chunk.length; parts.push(chunk); ranges.push(`${a + 1}-${b + 1}`); return true;
  };
  for (const i of idx.slice(1)) { if (i !== prev + 1) { if (!flush(start, prev)) return { text: parts.join("\n...\n"), ranges: ranges.join(",") }; start = i; } prev = i; }
  flush(start, prev);
  return parts.length ? { text: parts.join("\n...\n"), ranges: ranges.join(",") } : null;
}
