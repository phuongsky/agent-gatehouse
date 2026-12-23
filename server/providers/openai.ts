import type { ProviderAdapter, ProviderRequest, ProviderResult, ToolHost } from "./types.js";
import { config } from "../config.js";

export class OpenAICompatibleProvider implements ProviderAdapter {
  id = "openai-compatible"; kind = "api" as const;
  available() { return Boolean(config.openai.baseUrl && config.openai.apiKey && config.openai.model); }
  async run(input: ProviderRequest): Promise<ProviderResult> {
    if (!this.available()) throw new Error("OpenAI-compatible provider is not configured.");
    const base = config.openai.baseUrl!.replace(/\/+$/, "");
    const response = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${config.openai.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: input.model ?? config.openai.model,
        messages: [{ role: "system", content: input.system }, { role: "user", content: input.prompt }],
        temperature: 0.2
      })
    });
    if (!response.ok) throw new Error(`OpenAI-compatible API ${response.status}: ${(await response.text()).slice(0, 1000)}`);
    const data = await response.json() as any;
    return { provider: this.id, model: data.model ?? config.openai.model!, text: data.choices?.[0]?.message?.content ?? "" };
  }

  /** Chat-completions tool loop. Gateways that reject the `tools` parameter fall back to a plain run. */
  async runWithTools(input: ProviderRequest, host: ToolHost): Promise<ProviderResult> {
    if (!this.available()) throw new Error("OpenAI-compatible provider is not configured.");
    const url = `${config.openai.baseUrl!.replace(/\/+$/, "")}/chat/completions`;
    const headers = { "Authorization": `Bearer ${config.openai.apiKey}`, "Content-Type": "application/json" };
    const tools = host.defs.map(d => ({ type: "function", function: { name: d.name, description: d.description, parameters: d.inputSchema } }));
    const messages: any[] = [{ role: "system", content: input.system }, { role: "user", content: input.prompt }];
    const maxTurns = host.maxCalls + 2;
    let model = input.model ?? config.openai.model!;
    for (let turn = 0; turn < maxTurns; turn++) {
      const lastTurn = turn === maxTurns - 1;
      const response = await fetch(url, {
        method: "POST", headers,
        body: JSON.stringify({
          model, temperature: 0.2,
          ...(lastTurn ? {} : { tools }),
          messages: lastTurn ? [...messages, { role: "user", content: "Tool budget is exhausted. Write your final answer now using only what you have seen." }] : messages
        })
      });
      if (!response.ok) {
        const body = (await response.text()).slice(0, 1000);
        if (turn === 0 && [400, 404, 422].includes(response.status)) {
          const plain = await this.run(input);
          return { ...plain, note: `This gateway/model rejected tool calling (HTTP ${response.status}); the project snapshot was used instead.` };
        }
        throw new Error(`OpenAI-compatible API ${response.status}: ${body}`);
      }
      const data = await response.json() as any;
      model = data.model ?? model;
      const msg = data.choices?.[0]?.message ?? {};
      const calls: any[] = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      if (!calls.length || lastTurn) return { provider: this.id, model, text: typeof msg.content === "string" ? msg.content : "" };
      messages.push(msg);
      for (const c of calls) {
        let args: unknown = {};
        let parseError = "";
        try { args = c.function?.arguments ? JSON.parse(c.function.arguments) : {}; } catch { parseError = "Tool arguments were not valid JSON."; }
        const r = parseError ? { ok: false, output: parseError } : host.call(String(c.function?.name), args);
        messages.push({ role: "tool", tool_call_id: c.id, content: r.ok ? r.output : `ERROR: ${r.output}` });
      }
    }
    throw new Error("Tool loop ended without an answer.");
  }
}
