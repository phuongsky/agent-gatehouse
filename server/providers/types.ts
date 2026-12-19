export type ProviderRequest = {
  system: string;
  prompt: string;
  model?: string;
  maxTokens?: number;
};
export type ProviderResult = { text: string; provider: string; model: string };
export interface ProviderAdapter {
  id: string;
  kind: "api" | "cli" | "mock";
  available(): boolean;
  run(input: ProviderRequest): Promise<ProviderResult>;
}
