import type { ProviderAdapter, ProviderRequest, ProviderResult } from "./types.js";
export class MockProvider implements ProviderAdapter {
  id = "mock"; kind = "mock" as const;
  available() { return true; }
  async run(input: ProviderRequest): Promise<ProviderResult> {
    return {
      provider: this.id, model: "deterministic-demo",
      text: `[DEMO MODE — no external model was called]\n\nRole instructions:\n${input.system}\n\nTask:\n${input.prompt}\n\nSuggested next step: configure an API or CLI provider in .env, then rerun this agent.`
    };
  }
}
