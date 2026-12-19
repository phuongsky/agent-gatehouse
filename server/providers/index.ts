import type { ProviderAdapter } from "./types.js";
import { MockProvider } from "./mock.js";
import { OpenAICompatibleProvider } from "./openai.js";
import { AnthropicProvider } from "./anthropic.js";
import { CliProvider } from "./cli.js";

export const providers: ProviderAdapter[] = [
  new AnthropicProvider(),
  new OpenAICompatibleProvider(),
  new CliProvider("claude-cli", "claude", p => ["-p", p, "--output-format", "text"]),
  new CliProvider("codex-cli", "codex", p => ["exec", "--sandbox", "read-only", p]),
  new CliProvider("qwen-cli", "qwen", p => ["--prompt", p]),
  new MockProvider()
];
export function getProvider(id: string) {
  const provider = providers.find(x => x.id === id);
  if (!provider) throw new Error(`Unknown provider: ${id}`);
  return provider;
}
