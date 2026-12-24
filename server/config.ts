import "dotenv/config";
import path from "node:path";

// ';'-separated; tolerates surrounding spaces and quotes (e.g. HACC_ALLOWED_PROJECT_ROOTS= "E:\My Projects").
const list = (value?: string) => (value ?? "")
  .split(";").map(x => x.trim().replace(/^(["'])(.*)\1$/, "$2").trim()).filter(Boolean).map(x => path.resolve(x));

export const config = {
  host: process.env.HACC_HOST ?? "127.0.0.1",
  port: Number(process.env.HACC_PORT ?? 4317),
  dataDir: path.resolve(process.env.HACC_DATA_DIR ?? "./data"),
  allowedProjectRoots: list(process.env.HACC_ALLOWED_PROJECT_ROOTS),
  allowCli: process.env.HACC_ALLOW_CLI === "true",
  executorLevel: (["off", "dry-run", "worktree", "apply"].includes(process.env.HACC_EXECUTOR ?? "")
    ? process.env.HACC_EXECUTOR : "off") as "off" | "dry-run" | "worktree" | "apply",
  executorMaxOperations: Number(process.env.HACC_EXECUTOR_MAX_OPERATIONS ?? 50),
  executorMaxFileBytes: Number(process.env.HACC_EXECUTOR_MAX_FILE_BYTES ?? 500_000),
  /** Max time a headless agent CLI may run in a worktree. */
  dispatchTimeoutMs: Number(process.env.HACC_DISPATCH_TIMEOUT_MS ?? 600_000),
  /** How many headless agents may run at the same time (others wait in a queue). */
  maxParallel: Math.max(1, Number(process.env.HACC_MAX_PARALLEL ?? 2)),
  /** When true, a diff cannot be approved until a cross-review of that exact diff exists. */
  requireReview: process.env.HACC_REQUIRE_REVIEW === "true" || process.env.HACC_REQUIRE_REVIEW === "passing",
  /** HACC_REQUIRE_REVIEW=passing: the newest review of that diff must also say APPROVE. */
  reviewMustPass: process.env.HACC_REQUIRE_REVIEW === "passing",
  /** Max automatic "reviewer asks for changes -> another agent fixes" rounds. */
  maxReviseRounds: Math.min(3, Math.max(1, Number(process.env.HACC_MAX_REVISE_ROUNDS ?? 2))),
  maestroStateDir: process.env.HACC_MAESTRO_STATE_DIR ?? "",
  maestroAllowedRoots: list(process.env.HACC_ALLOWED_MAESTRO_ROOTS),
  openai: {
    baseUrl: process.env.OPENAI_BASE_URL,
    apiKey: process.env.OPENAI_API_KEY,
    model: process.env.OPENAI_MODEL
  },
  anthropic: {
    baseUrl: process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com",
    apiKey: process.env.ANTHROPIC_API_KEY,
    model: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-5"
  }
};
