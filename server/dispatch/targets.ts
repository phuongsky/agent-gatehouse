/**
 * Who can be given a work order.
 * - "cli" targets are run headless by HACC inside the execution's worktree (needs HACC_ALLOW_CLI=true).
 *   The prompt goes through stdin so no user text ever reaches a shell command line.
 * - "manual" targets are IDE extensions with no external API (Cline, Roo Code, Kilo Code, Antigravity ...):
 *   HACC prepares the work order and the worktree folder; you open the folder in the IDE and paste the order.
 * Flags below follow each CLI's documented non-interactive mode but were NOT verified against installed versions.
 */
export interface Target { id: string; label: string; kind: "cli" | "manual"; command?: string; args?: string[]; family: string }
export const TARGETS: Target[] = [
  { id: "claude-code", label: "Claude Code (headless CLI)", kind: "cli", command: "claude", family: "anthropic",
    // No Bash tool: the agent can read and edit files but not run commands.
    args: ["-p", "--allowedTools", "Read,Glob,Grep,Edit,Write", "--permission-mode", "acceptEdits", "--output-format", "text"] },
  { id: "codex", label: "Codex (headless CLI)", kind: "cli", command: "codex", family: "openai",
    args: ["exec", "--sandbox", "workspace-write", "-"] },
  { id: "cline", label: "Cline (open worktree in IDE)", kind: "manual", family: "unknown" },
  { id: "roo-code", label: "Roo Code (open worktree in IDE)", kind: "manual", family: "unknown" },
  { id: "kilo-code", label: "Kilo Code (open worktree in IDE)", kind: "manual", family: "unknown" },
  { id: "antigravity", label: "Antigravity (open worktree in IDE)", kind: "manual", family: "google" },
  { id: "other", label: "Any other agent (open worktree in IDE)", kind: "manual", family: "unknown" },
];
export const getTarget = (id: string) => {
  const t = TARGETS.find(x => x.id === id);
  if (!t) throw new Error(`Unknown dispatch target: ${id}`);
  return t;
};
