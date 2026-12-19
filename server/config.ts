import "dotenv/config";
import path from "node:path";

const list = (value?: string) => (value ?? "")
  .split(";").map(x => x.trim()).filter(Boolean).map(x => path.resolve(x));

export const config = {
  host: process.env.HACC_HOST ?? "127.0.0.1",
  port: Number(process.env.HACC_PORT ?? 4317),
  dataDir: path.resolve(process.env.HACC_DATA_DIR ?? "./data"),
  allowedProjectRoots: list(process.env.HACC_ALLOWED_PROJECT_ROOTS),
  allowCli: process.env.HACC_ALLOW_CLI === "true",
<<<<<<< HEAD
=======
  executorLevel: (["off", "dry-run", "worktree", "apply"].includes(process.env.HACC_EXECUTOR ?? "")
    ? process.env.HACC_EXECUTOR : "off") as "off" | "dry-run" | "worktree" | "apply",
  maestroStateDir: process.env.HACC_MAESTRO_STATE_DIR ?? "",
>>>>>>> ffe4f0a (Initial release: AAGIO MVP 0.2.0)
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
