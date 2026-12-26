/**
 * Settings come from AGH_* environment variables (Agent Gatehouse).
 * The older HACC_* names keep working so existing .env files do not break; AGH_* wins when both are set.
 * An empty AGH_* value counts as "not set" so a fresh .env.example does not hide an older HACC_* value.
 */
export function envVar(name: string): string | undefined {
  const next = process.env[`AGH_${name}`];
  if (next !== undefined && next !== "") return next;
  return process.env[`HACC_${name}`];
}

/** Old-style names that are set and have no AGH_* twin, for a one-time hint at startup. */
export function legacyEnvNames(): string[] {
  return Object.keys(process.env).filter(k => k.startsWith("HACC_") && (process.env[`AGH_${k.slice(5)}`] ?? "") === "").sort();
}
