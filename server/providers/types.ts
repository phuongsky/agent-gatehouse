export type ProviderRequest = {
  system: string;
  prompt: string;
  model?: string;
  maxTokens?: number;
};
export type ProviderResult = { text: string; provider: string; model: string; note?: string };
export interface ProviderAdapter {
  id: string;
  kind: "api" | "cli" | "mock";
  available(): boolean;
  run(input: ProviderRequest): Promise<ProviderResult>;
  /** Optional: a tool-use loop so the model can open files itself. */
  runWithTools?(input: ProviderRequest, host: ToolHost): Promise<ProviderResult>;
}

/** Read-only file tools offered to a model during one agent run. */
export interface ToolDef { name: string; description: string; inputSchema: Record<string, unknown> }
export interface ToolCallLog { name: string; args: string; ok: boolean; bytes: number }
export interface ToolHost {
  defs: ToolDef[];
  maxCalls: number;
  call(name: string, input: unknown): { ok: boolean; output: string };
  log(): ToolCallLog[];
}
