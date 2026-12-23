import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Fixtures follow the documented/observed formats; they are NOT captures from real installs.
let tmp: string;
const j = (...o: Array<object | string>) => o.map(x => (typeof x === "string" ? x : JSON.stringify(x))).join("\n") + "\n";
const w = (p: string, c: string) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hub-"));
  process.env.HACC_CHAT_HOME = tmp; process.env.HACC_CHAT_APPDATA = path.join(tmp, "appdata"); process.env.HACC_CHAT_HUB = "on";
  w(path.join(tmp, ".claude/projects/-work-app/s1.jsonl"), j(
    { type: "user", cwd: "/work/app", timestamp: "2026-01-01T10:00:00Z", message: { role: "user", content: "Fix the login bug. key sk-ant-abcdefghijklmnopqrstuvwx" } },
    { type: "assistant", message: { role: "assistant", content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "Root cause: missing await in auth.ts" }, { type: "tool_use", name: "Read", input: {} }] } },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", content: "x" }] } },
    { type: "assistant", isSidechain: true, message: { role: "assistant", content: "subagent noise" } },
    "not json"));
  w(path.join(tmp, ".codex/sessions/2026/01/02/rollout-2026-01-02T00-00-00-abc.jsonl"), j(
    { timestamp: "t", type: "session_meta", payload: { id: "abc", cwd: "/work/api" } },
    { timestamp: "t", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>cwd</environment_context>" }] } },
    { timestamp: "t", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Add pagination" }] } },
    { timestamp: "t", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Added limit/offset." }] } },
    { timestamp: "t", type: "event_msg", payload: { type: "agent_message", message: "Added limit/offset." } }));
  w(path.join(tmp, "appdata/Cursor/User/globalStorage/rooveterinaryinc.roo-cline/tasks/t1/api_conversation_history.json"), JSON.stringify([
    { role: "user", content: [{ type: "text", text: "<task>\nRefactor utils\n</task>" }, { type: "text", text: "<environment_details>secret stuff</environment_details>" }] },
    { role: "assistant", content: [{ type: "text", text: "Done, split into 3 files." }] }]));
  w(path.join(tmp, ".gemini/antigravity/brain/c1/task.md"), "# Migrate DB\n- [x] step\n");
  w(path.join(tmp, ".gemini/antigravity/conversations/c1.pb"), "\u0000\u0001binary");
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("chat hub", () => {
  it("lists sessions from all sources and ignores binary .pb", async () => {
    const { listSessions } = await import("./index.js");
    const s = listSessions();
    expect(s.map(x => x.source).sort()).toEqual(["antigravity", "claude-code", "codex", "roo-code"]);
    expect(s.find(x => x.source === "roo-code")!.title).toBe("Refactor utils");
    expect(s.find(x => x.source === "roo-code")!.origin).toBe("Cursor");
    expect(s.find(x => x.source === "codex")!.cwd).toBe("/work/api");
    expect(s.find(x => x.source === "claude-code")!.title).not.toContain("sk-ant-abcdef");
  });
  it("parses Claude Code: drops thinking, sidechains and tool noise by default, redacts secrets", async () => {
    const { listSessions, getSession } = await import("./index.js");
    const id = listSessions({ source: "claude-code" })[0]!.id;
    const { messages, session } = getSession(id);
    expect(messages.map(m => m.role)).toEqual(["user", "assistant"]);
    expect(messages[0]!.text).toContain("[REDACTED API KEY]");
    expect(messages.some(m => m.text.includes("subagent") || m.text.includes("hmm"))).toBe(false);
    expect(session.cwd).toBe("/work/app");
    expect(getSession(id, { tools: true }).messages.some(m => m.role === "tool")).toBe(true);
  });
  it("parses Codex without double counting and skips injected context", async () => {
    const { listSessions, getSession } = await import("./index.js");
    const { messages } = getSession(listSessions({ source: "codex" })[0]!.id);
    expect(messages.map(m => m.text)).toEqual(["Add pagination", "Added limit/offset."]);
  });
  it("strips Cline environment_details", async () => {
    const { listSessions, getSession } = await import("./index.js");
    const { messages } = getSession(listSessions({ source: "roo-code" })[0]!.id);
    expect(messages.map(m => m.text)).toEqual(["Refactor utils", "Done, split into 3 files."]);
  });
  it("reads Antigravity brain markdown", async () => {
    const { listSessions, getSession } = await import("./index.js");
    const s = listSessions({ source: "antigravity" })[0]!;
    expect(s.title).toBe("Migrate DB"); expect(s.note).toMatch(/not readable/);
    expect(getSession(s.id).messages[0]!.text).toContain("task.md");
  });
  it("rejects ids pointing outside the chat roots", async () => {
    const { getSession } = await import("./index.js");
    const evil = Buffer.from(`codex||jsonl|/etc/passwd`).toString("base64url");
    expect(() => getSession(evil)).toThrow(/unsafe/);
    const link = path.join(tmp, ".codex/sessions/escape.jsonl"); fs.symlinkSync("/etc/hostname", link);
    expect(() => getSession(Buffer.from(`codex||jsonl|${link}`).toString("base64url"))).toThrow(/unsafe/);
  });
  it("builds a capped markdown bundle", async () => {
    const { listSessions, buildBundle } = await import("./index.js");
    const ids = listSessions().filter(s => s.source !== "antigravity").map(s => s.id);
    const b = buildBundle(ids, { assistantOnly: true });
    expect(b.markdown).toContain("Root cause: missing await"); expect(b.markdown).not.toContain("**User:**");
    expect(buildBundle(ids, { maxChars: 2000 }).chars).toBeLessThanOrEqual(2100);
  });
});
