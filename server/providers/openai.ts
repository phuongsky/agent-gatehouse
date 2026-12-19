import type { ProviderAdapter, ProviderRequest, ProviderResult } from "./types.js";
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
}
