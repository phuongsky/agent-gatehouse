/** Pure helpers for choosing which running dashboard the live webview should embed. */

/** Candidate dashboard URLs in priority order: explicit setting, the API server (serves the built dashboard), then Vite dev. */
export function candidateUrls(setting: string, apiBase: string): string[] {
  const list = [setting.trim(), apiBase.trim(), "http://127.0.0.1:5173"].filter(Boolean);
  return [...new Set(list.map(u => u.replace(/\/+$/, "")))].filter(isLoopbackHttp);
}

/** Only loopback http(s) targets may be embedded (the dashboard holds a local API token). */
export function isLoopbackHttp(u: string): boolean {
  try {
    const url = new URL(u);
    return (url.protocol === "http:" || url.protocol === "https:") && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  } catch { return false; }
}

export function looksLikeDashboard(html: string): boolean {
  return /<div id="root"/.test(html);
}
