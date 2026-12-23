export type ChatSource = "claude-code" | "codex" | "cline" | "roo-code" | "kilo-code" | "antigravity";
export interface ChatMessage { role: "user" | "assistant" | "tool" | "system"; text: string; ts?: string }
export interface ChatSession {
  id: string; source: ChatSource; title: string; cwd?: string; updatedAt: string; messageCount?: number;
  /** Where it was read from, e.g. "Cursor" for a Cline task stored in Cursor's globalStorage. */
  origin?: string; note?: string;
}
export interface SessionRef { source: ChatSource; file: string; origin?: string; mtimeMs: number; kind: "jsonl" | "cline-task" | "brain-dir" }
