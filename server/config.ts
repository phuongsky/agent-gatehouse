import "dotenv/config";
import { envVar } from "./env.js";
import path from "node:path";

// ';'-separated; tolerates surrounding spaces and quotes (e.g. AGH_ALLOWED_PROJECT_ROOTS= "E:\My Projects").
const list = (value?: string) => (value ?? "")
  .split(";").map(x => x.trim().replace(/^(["'])(.*)\1$/, "$2").trim()).filter(Boolean).map(x => path.resolve(x));

export const config = {
  host: envVar("HOST") ?? "127.0.0.1",
  port: Number(envVar("PORT") ?? 4317),
  dataDir: path.resolve(envVar("DATA_DIR") ?? "./data"),
  allowedProjectRoots: list(envVar("ALLOWED_PROJECT_ROOTS")),
  allowCli: envVar("ALLOW_CLI") === "true",
  executorLevel: (["off", "dry-run", "worktree", "apply"].includes(envVar("EXECUTOR") ?? "")
    ? envVar("EXECUTOR") : "off") as "off" | "dry-run" | "worktree" | "apply",
  executorMaxOperations: Number(envVar("EXECUTOR_MAX_OPERATIONS") ?? 50),
  executorMaxFileBytes: Number(envVar("EXECUTOR_MAX_FILE_BYTES") ?? 500_000),
  /** Max time a headless agent CLI may run in a worktree. */
  dispatchTimeoutMs: Number(envVar("DISPATCH_TIMEOUT_MS") ?? 600_000),
  /** How many headless agents may run at the same time (others wait in a queue). */
  maxParallel: Math.max(1, Number(envVar("MAX_PARALLEL") ?? 2)),
  /** When true, a diff cannot be approved until a cross-review of that exact diff exists. */
  requireReview: envVar("REQUIRE_REVIEW") === "true" || envVar("REQUIRE_REVIEW") === "passing",
  /** AGH_REQUIRE_REVIEW=passing: the newest review of that diff must also say APPROVE. */
  reviewMustPass: envVar("REQUIRE_REVIEW") === "passing",
  /** Max automatic "reviewer asks for changes -> another agent fixes" rounds. */
  maxReviseRounds: Math.min(3, Math.max(1, Number(envVar("MAX_REVISE_ROUNDS") ?? 2))),
  maestroStateDir: envVar("MAESTRO_STATE_DIR") ?? "",
  maestroAllowedRoots: list(envVar("ALLOWED_MAESTRO_ROOTS")),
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
