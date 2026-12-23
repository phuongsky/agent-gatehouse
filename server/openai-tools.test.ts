import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { describe, expect, it, afterAll } from "vitest";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-oai-"));
fs.mkdirSync(path.join(root, "src"));
fs.writeFileSync(path.join(root, "src", "App.tsx"), "export const Overview = 1;\n");
fs.writeFileSync(path.join(root, ".env"), "SECRET=1");

// Fake gateway must be listening before ./config is first imported.
const bodies: any[] = []; let script: Array<{ status?: number; body: any }> = [];
const server = http.createServer((req, res) => {
  let raw = ""; req.on("data", c => raw += c);
  req.on("end", () => { bodies.push(JSON.parse(raw)); const n = script.shift()!; res.statusCode = n.status ?? 200; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(n.body)); });
});
await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
process.env.OPENAI_API_KEY = "k"; process.env.OPENAI_MODEL = "gpt-test";
afterAll(() => { server.close(); });
const { createProjectToolHost, TOOL_LIMITS } = await import("./agent-tools.js");
const { OpenAICompatibleProvider } = await import("./providers/openai.js");

const toolCall = (id: string, name: string, args: unknown) => ({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } }] } }] });
const final = (text: string) => ({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: text } }] });

describe("OpenAI-compatible tool loop (fake gateway)", () => {
  it("runs tool calls, returns role:tool messages, and gives the final answer", async () => {
    bodies.length = 0;
    script = [
      { body: toolCall("c1", "search", { query: "overview" }) },
      { body: toolCall("c2", "read_file", { path: ".env" }) },
      { body: toolCall("c3", "read_file", "{not json") },
      { body: final("Answer: src/App.tsx:1") }
    ];
    const host = createProjectToolHost(root);
    const r = await new OpenAICompatibleProvider().runWithTools({ system: "s", prompt: "p" }, host);
    expect(r.text).toBe("Answer: src/App.tsx:1");
    expect(bodies[0].tools[0]).toMatchObject({ type: "function", function: { name: "list_dir" } });
    const toolMsgs = (i: number) => bodies[i].messages.filter((m: any) => m.role === "tool");
    expect(toolMsgs(1)[0]).toMatchObject({ tool_call_id: "c1" });
    expect(toolMsgs(1)[0].content).toContain("src/App.tsx:1");
    expect(toolMsgs(2).at(-1).content).toMatch(/^ERROR: .*protected/);          // .env refused
    expect(toolMsgs(3).at(-1).content).toMatch(/not valid JSON/);               // bad arguments handled
    expect(host.log().map(l => l.ok)).toEqual([true, false]);                   // the bad-JSON call never reached the host
  });

  it("falls back to a plain run when the gateway rejects tools", async () => {
    bodies.length = 0;
    script = [{ status: 400, body: { error: "tools not supported" } }, { body: final("plain answer") }];
    const r = await new OpenAICompatibleProvider().runWithTools({ system: "s", prompt: "p" }, createProjectToolHost(root));
    expect(r.text).toBe("plain answer");
    expect(r.note).toMatch(/rejected tool calling/);
    expect(bodies[1].tools).toBeUndefined();
  });

  it("does not hide real server errors after the first turn and caps the loop", async () => {
    bodies.length = 0;
    const again = { body: toolCall("x", "list_dir", {}) };
    script = [again, again, again, { body: final("done") }];
    const host = createProjectToolHost(root, { ...TOOL_LIMITS, maxCalls: 1 });      // maxTurns = 3
    const r = await new OpenAICompatibleProvider().runWithTools({ system: "s", prompt: "p" }, host);
    expect(bodies).toHaveLength(3);
    expect(bodies[2].tools).toBeUndefined();
    expect(r.text).toBe("");
    script = [again, { status: 500, body: { error: "boom" } }];
    await expect(new OpenAICompatibleProvider().runWithTools({ system: "s", prompt: "p" }, createProjectToolHost(root))).rejects.toThrow(/500/);
  });
});
