import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { describe, expect, it, afterAll } from "vitest";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-tools-"));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-tools-out-"));
fs.mkdirSync(path.join(root, "src")); fs.mkdirSync(path.join(root, "node_modules"));
fs.writeFileSync(path.join(root, "src", "App.tsx"), Array.from({ length: 500 }, (_, i) => `line ${i + 1} ${i === 41 ? "Overview menu" : ""}`).join("\n"));
fs.writeFileSync(path.join(root, ".env"), "SECRET=1");
fs.writeFileSync(path.join(root, "node_modules", "x.js"), "overview");
fs.writeFileSync(path.join(outside, "secret.txt"), "TOPSECRET");
try { fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "src", "link.txt")); } catch { /* no symlink rights */ }


// The fake API must be listening and configured BEFORE ./config is first imported.
const bodies: any[] = []; let script: any[] = [];
const server = http.createServer((req, res) => {
  let raw = ""; req.on("data", c => raw += c);
  req.on("end", () => { bodies.push(JSON.parse(raw)); const next = script.shift(); res.setHeader("content-type", "application/json"); res.end(JSON.stringify(next)); });
});
await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
process.env.ANTHROPIC_API_KEY = "test-key";
afterAll(() => { server.close(); });
const { createProjectToolHost, TOOL_LIMITS } = await import("./agent-tools.js");

describe("project tools", () => {
  it("lists, searches and reads with line numbers", () => {
    const h = createProjectToolHost(root);
    expect(h.call("list_dir", { path: "" }).output).toBe("src/");              // node_modules and .env hidden
    const s = h.call("search", { query: "overview menu" });
    expect(s.output).toBe("src/App.tsx:42: line 42 Overview menu");
    const r = h.call("read_file", { path: "src/App.tsx", start_line: 40, end_line: 43 });
    expect(r.output).toContain("[src/App.tsx lines 40-43 of 500]");
    expect(r.output).toContain("42: line 42 Overview menu");
  });
  it("caps reads at 400 lines and defaults to 300", () => {
    const h = createProjectToolHost(root);
    expect(h.call("read_file", { path: "src/App.tsx" }).output).toContain("lines 1-300 of 500");
    expect(h.call("read_file", { path: "src/App.tsx", start_line: 1, end_line: 500 }).output).toContain("lines 1-400 of 500");
  });
  it("blocks protected paths, traversal, absolute paths and symlinks", () => {
    const h = createProjectToolHost(root);
    for (const p of [".env", "../x", "/etc/passwd", "src/link.txt"]) {
      const r = h.call("read_file", { path: p });
      expect(r.ok, p).toBe(false);
      expect(r.output).not.toContain("TOPSECRET");
    }
    expect(h.call("search", { query: "secret" }).output).not.toContain("SECRET=1");
    expect(h.call("nope", {}).ok).toBe(false);
  });
  it("enforces the call budget and logs every call", () => {
    const h = createProjectToolHost(root, { ...TOOL_LIMITS, maxCalls: 2 });
    h.call("list_dir", {}); h.call("list_dir", {});
    const third = h.call("list_dir", {});
    expect(third.ok).toBe(false);
    expect(third.output).toMatch(/budget/);
    expect(h.log().map(l => l.name)).toEqual(["list_dir", "list_dir", "list_dir"]);
  });
});

describe("Anthropic tool loop (fake API server)", () => {
  it("executes tool_use blocks, feeds tool_result back, and returns the final text", async () => {
    bodies.length = 0;
    script = [
      { model: "m", stop_reason: "tool_use", content: [{ type: "text", text: "looking" }, { type: "tool_use", id: "tu_1", name: "search", input: { query: "overview" } }] },
      { model: "m", stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_2", name: "read_file", input: { path: ".env" } }] },
      { model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "Answer: see src/App.tsx:42" }] }
    ];
    const { AnthropicProvider } = await import("./providers/anthropic.js");
    const host = createProjectToolHost(root);
    const r = await new AnthropicProvider().runWithTools({ system: "s", prompt: "p" }, host);
    expect(r.text).toBe("Answer: see src/App.tsx:42");
    expect(bodies).toHaveLength(3);
    expect(bodies[0].tools.map((t: any) => t.name)).toEqual(["list_dir", "search", "read_file"]);
    const second = bodies[1].messages.at(-1).content[0];
    expect(second).toMatchObject({ type: "tool_result", tool_use_id: "tu_1" });
    expect(second.content).toContain("src/App.tsx:42");
    const third = bodies[2].messages.at(-1).content[0];
    expect(third).toMatchObject({ tool_use_id: "tu_2", is_error: true });       // protected path refused, loop continues
    expect(host.log().map(l => [l.name, l.ok])).toEqual([["search", true], ["read_file", false]]);
  });

  it("stops looping when the model keeps asking for tools", async () => {
    bodies.length = 0;
    const again = { model: "m", stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "list_dir", input: {} }] };
    script = [again, again, again, { model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "final" }] }];
    const { AnthropicProvider } = await import("./providers/anthropic.js");
    const host = createProjectToolHost(root, { ...TOOL_LIMITS, maxCalls: 1 });   // maxTurns = 3
    const r = await new AnthropicProvider().runWithTools({ system: "s", prompt: "p" }, host);
    expect(bodies).toHaveLength(3);
    expect(bodies[2].tools).toBeUndefined();                                       // last turn: no tools, asked to answer
    expect(r.text).toBe("");                                                       // fake kept sending tool_use blocks only
  });
});
