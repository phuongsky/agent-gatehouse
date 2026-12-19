import { spawn } from "node:child_process";
import type { ProviderAdapter, ProviderRequest, ProviderResult } from "./types.js";
import { config } from "../config.js";

/**
 * CLI adapter is intentionally disabled by default. It uses spawn(..., shell:false)
 * and a fixed executable/argument template. Do not pass user-controlled shell strings.
 */
export class CliProvider implements ProviderAdapter {
  kind = "cli" as const;
  constructor(public id: string, private command: string, private args: (prompt: string) => string[]) {}
  available() { return config.allowCli; }
  async run(input: ProviderRequest): Promise<ProviderResult> {
    if (!config.allowCli) throw new Error("CLI providers are disabled. Set HACC_ALLOW_CLI=true only after reviewing the command.");
    const args = this.args(`${input.system}\n\n${input.prompt}`);
    return await new Promise((resolve, reject) => {
      const child = spawn(this.command, args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      child.stdout.setEncoding("utf8").on("data", x => stdout += x);
      child.stderr.setEncoding("utf8").on("data", x => stderr += x);
      child.on("error", reject);
      child.on("close", code => code === 0
        ? resolve({ provider: this.id, model: "cli-default", text: stdout })
        : reject(new Error(`${this.id} exited ${code}: ${stderr.slice(0, 1000)}`)));
    });
  }
}
