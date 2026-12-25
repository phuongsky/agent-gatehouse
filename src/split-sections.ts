/** One piece per markdown heading (or numbered point); falls back to paragraphs. */
export function splitSections(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const cut = (re: RegExp) => { const at = lines.flatMap((l, i) => (re.test(l) ? [i] : [])); return at.length >= 2 ? at : null; };
  const at = cut(/^#{1,3}\s+\S/) ?? cut(/^\d+[.)]\s+\S/) ?? cut(/^\s*[-*]\s+\*\*\S/);
  if (at) return at.map((s, k) => lines.slice(s, at[k + 1] ?? lines.length).join("\n").trim()).filter(Boolean);
  const paras = text.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  return paras.length >= 2 ? paras : [text.trim()].filter(Boolean);
}

