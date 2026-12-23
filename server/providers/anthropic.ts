import type { ProviderAdapter, ProviderRequest, ProviderResult, ToolHost } from "./types.js";
import { config } from "../config.js";

export class AnthropicProvider implements ProviderAdapter {
  id = "anthropic"; kind = "api" as const;
  available() { return Boolean(config.anthropic.apiKey); }
  async run(input: ProviderRequest): Promise<ProviderResult> {
    if (!this.available()) throw new Error("Anthropic provider is not configured.");
    const response = await fetch(`${config.anthropic.baseUrl.replace(/\/+$/, "")}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": config.anthropic.apiKey!,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: input.model ?? config.anthropic.model,
        max_tokens: input.maxTokens ?? 4096,
        system: input.system,
        messages: [{ role: "user", content: input.prompt }]
      })
    });
    if (!response.ok) throw new Error(`Anthropic API ${response.status}: ${(await response.text()).slice(0, 1000)}`);
    const data = await response.json() as any;
    const text = (data.content ?? []).filter((x: any) => x.type === "text").map((x: any) => x.text).join("\n");
    return { provider: this.id, model: data.model ?? config.anthropic.model, text };
  }

  /** Tool-use loop: the model may call the host's read-only tools until it answers or the budget is spent. */
  async runWithTools(input: ProviderRequest, host: ToolHost): Promise<ProviderResult> {
    if (!this.available()) throw new Error("Anthropic provider is not configured.");
    const url = `${config.anthropic.baseUrl.replace(/\/+$/, "")}/v1/messages`;
    const headers = { "x-api-key": config.anthropic.apiKey!, "anthropic-version": "2023-06-01", "content-type": "application/json" };
    const messages: Array<{ role: "user" | "assistant"; content: unknown }> = [{ role: "user", content: input.prompt }];
    const tools = host.defs.map(d => ({ name: d.name, description: d.description, input_schema: d.inputSchema }));
    const maxTurns = host.maxCalls + 2;
    let model = input.model ?? config.anthropic.model;
    for (let turn = 0; turn < maxTurns; turn++) {
      const lastTurn = turn === maxTurns - 1;
      const response = await fetch(url, {
        method: "POST", headers,
        body: JSON.stringify({
          model, max_tokens: input.maxTokens ?? 4096, system: input.system,
          ...(lastTurn ? {} : { tools }),
          messages: lastTurn ? [...messages, { role: "user", content: "Tool budget is exhausted. Write your final answer now using only what you have seen." }] : messages
        })
      });
      if (!response.ok) throw new Error(`Anthropic API ${response.status}: ${(await response.text()).slice(0, 1000)}`);
      const data = await response.json() as any;
      model = data.model ?? model;
      const blocks: any[] = data.content ?? [];
      const uses = blocks.filter(b => b.type === "tool_use");
      if (data.stop_reason !== "tool_use" || !uses.length || lastTurn) {
        const text = blocks.filter(b => b.type === "text").map(b => b.text).join("\n");
        return { provider: this.id, model, text };
      }
      messages.push({ role: "assistant", content: blocks });
      messages.push({
        role: "user",
        content: uses.map(u => {
          const r = host.call(String(u.name), u.input);
          return { type: "tool_result", tool_use_id: u.id, content: r.output, ...(r.ok ? {} : { is_error: true }) };
        })
      });
    }
    throw new Error("Tool loop ended without an answer.");
  }
}
