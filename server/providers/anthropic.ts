import type { ProviderAdapter, ProviderRequest, ProviderResult } from "./types.js";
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
}
