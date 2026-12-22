import * as vscode from "vscode";
import * as fs from "node:fs";
import * as path from "node:path";
import * as http from "node:http";
import { randomBytes } from "node:crypto";
import { isAllowed } from "./allowlist";
import { candidateUrls, looksLikeDashboard } from "./dashboard-url";

/** Token source: gatehouse.dataDir/api-token if configured, otherwise ask the local server (/api/session, loopback only). */
async function getToken(apiBase: string): Promise<string> {
  const dir = vscode.workspace.getConfiguration("gatehouse").get<string>("dataDir") ?? "";
  if (dir) return fs.readFileSync(path.join(dir, "api-token"), "utf8").trim();
  const r = await httpRequest(apiBase, "GET", "/api/session", undefined, "");
  if (r.status !== 200) throw new Error(`Cannot reach Agent Gatehouse at ${apiBase} (HTTP ${r.status}). Is 'npm run dev' running?`);
  return (JSON.parse(r.text) as { token: string }).token;
}

function httpRequest(base: string, method: string, urlPath: string, body: string | undefined, token: string) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const target = new URL(base + urlPath);
    const req = http.request({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname + target.search,
      method,
      headers: {
        "Content-Type": "application/json",
        "X-HACC-Token": token,
        ...(body ? { "Content-Length": Buffer.byteLength(body) } : {}),
      },
      timeout: 10000,
    }, res => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => { text += c; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
    });
    req.on("timeout", () => { req.destroy(new Error("API request timed out")); });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

export function activate(ctx: vscode.ExtensionContext) {
  ctx.subscriptions.push(
    vscode.commands.registerCommand("gatehouse.open", () => openPanel(ctx)),
    vscode.commands.registerCommand("gatehouse.openInBrowser", () =>
      vscode.env.openExternal(vscode.Uri.parse("http://127.0.0.1:5173"))),
    vscode.commands.registerCommand("gatehouse.openWorktree", (dir?: string) => {
      if (!dir) return void vscode.window.showErrorMessage("No worktree path supplied.");
      return vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(dir), { forceNewWindow: true });
    }),
  );
}

async function findDashboard(): Promise<string | undefined> {
  const cfg = vscode.workspace.getConfiguration("gatehouse");
  for (const url of candidateUrls(cfg.get<string>("dashboardUrl") ?? "", cfg.get<string>("apiBase") ?? "")) {
    try {
      const r = await httpRequest(url, "GET", "/", undefined, "");
      if (r.status === 200 && looksLikeDashboard(r.text)) return url;
    } catch { /* not running */ }
  }
  return undefined;
}

/** Live mode: embed the dashboard served by the running backend, so `git pull` + restart updates the UI with no reinstall. */
async function openLivePanel(ctx: vscode.ExtensionContext) {
  const panel = vscode.window.createWebviewPanel("gatehouse", "Agent Gatehouse", vscode.ViewColumn.Beside,
    { enableScripts: true, retainContextWhenHidden: true });
  const nonce = randomBytes(16).toString("hex");
  const render = async () => {
    const url = await findDashboard();
    const csp = (frame: string) => `default-src 'none'; frame-src ${frame}; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';`;
    if (url) {
      panel.webview.html = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp(url)}"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style></head><body><iframe src="${url}/" title="Agent Gatehouse"></iframe></body></html>`;
    } else {
      panel.webview.html = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp("'none'")}"><style>body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);padding:24px;line-height:1.5}code{background:var(--vscode-textCodeBlock-background);padding:2px 6px;border-radius:4px}button{margin-top:12px;padding:6px 14px}</style></head><body><h2>Agent Gatehouse is not running</h2><p>Open a terminal in the repository and run <code>npm run dev</code> (or <code>npm run build</code> then <code>npm start</code>), then retry.</p><button id="r">Retry</button><script nonce="${nonce}">const v=acquireVsCodeApi();document.getElementById("r").onclick=()=>v.postMessage({type:"retry"});</script></body></html>`;
    }
  };
  panel.webview.onDidReceiveMessage((m: { type: string }) => { if (m.type === "retry") void render(); });
  await render();
}

function openPanel(ctx: vscode.ExtensionContext) {
  if ((vscode.workspace.getConfiguration("gatehouse").get<string>("mode") ?? "live") === "live") return void openLivePanel(ctx);
  openBundledPanel(ctx);
}

function openBundledPanel(ctx: vscode.ExtensionContext) {
  const media = vscode.Uri.joinPath(ctx.extensionUri, "media");
  const panel = vscode.window.createWebviewPanel("gatehouse", "Agent Gatehouse", vscode.ViewColumn.Beside,
    { enableScripts: true, localResourceRoots: [media], retainContextWhenHidden: true });
  const nonce = randomBytes(16).toString("hex");
  let html = fs.readFileSync(path.join(media.fsPath, "index.html"), "utf8");
  const base = panel.webview.asWebviewUri(media).toString();
  html = html
    .replace(/(src|href)="\.?\/?assets\//g, `$1="${base}/assets/`)
    .replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${panel.webview.cspSource} data:; style-src ${panel.webview.cspSource}; script-src 'nonce-${nonce}' ${panel.webview.cspSource}; font-src ${panel.webview.cspSource};">`)
    .replace(/<script type="module"/, `<script nonce="${nonce}" type="module"`);
  panel.webview.html = html;

  const apiBase = vscode.workspace.getConfiguration("gatehouse").get<string>("apiBase")!;
  panel.webview.onDidReceiveMessage(async (m: { id: number; type: string; method: string; path: string; body?: string }) => {
    if (m.type !== "api") return;
    if (!isAllowed(m.method, m.path)) {
      return void panel.webview.postMessage({ id: m.id, status: 403, body: JSON.stringify({ error: "Blocked by extension allowlist" }) });
    }
    try {
      const r = await httpRequest(apiBase, m.method, m.path, m.body, await getToken(apiBase));
      panel.webview.postMessage({ id: m.id, status: r.status, body: r.text });
    } catch (e) {
      panel.webview.postMessage({ id: m.id, status: 502, body: JSON.stringify({ error: String(e) }) });
    }
  });
}

export function deactivate() {}