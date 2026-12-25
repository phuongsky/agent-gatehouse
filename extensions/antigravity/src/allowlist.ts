const ALLOWED: Array<[string, RegExp]> = [
  ["GET", /^\/api\/(health|agents|providers|projects|tasks|approvals|audit|executions|maestro(\/(sessions.*)?)?)$/],
  ["GET", /^\/api\/tasks\/[\w-]+\/runs$/],
  ["GET", /^\/api\/chats\/(status|sessions(\/[\w-]+)?)$/],
  ["POST", /^\/api\/chats\/bundle$/],
  ["GET", /^\/api\/executions\/[\w-]+$/],
  ["GET", /^\/api\/executions\/(targets|[\w-]+\/(dispatches|workorder|reviews|transcripts))$/],
  ["POST", /^\/api\/executions\/[\w-]+\/(dispatch|review|revise|split)$/],
  ["POST", /^\/api\/executions\/fanout$/],
  ["GET", /^\/api\/tasks\/[\w-]+\/(autopilot|export)$/],
  ["GET", /^\/api\/tasks\/[\w-]+\/runs\/[\w-]+\/export$/],
  ["GET", /^\/api\/export\/info$/],
  ["GET", /^\/api\/skills(\/preview)?$/],
  ["GET", /^\/api\/tasks\/[\w-]+\/skills$/],
  ["POST", /^\/api\/tasks\/[\w-]+\/skills$/],
  ["POST", /^\/api\/export\/(save|pick-folder)$/],
  ["POST", /^\/api\/tasks\/[\w-]+\/autopilot$/],
  ["POST", /^\/api\/tasks\/[\w-]+\/handoff$/],
  ["POST", /^\/api\/(tasks|projects|projects\/pick|projects\/register)$/],
  ["POST", /^\/api\/tasks\/[\w-]+\/(run-agent|context-preview|approval|link-maestro)$/],
  ["POST", /^\/api\/approvals\/[\w-]+\/decision$/],
  ["POST", /^\/api\/executions(\/[\w-]+\/(package|capture|apply|discard))?$/],
];

export function isAllowed(method: string, urlPath: string): boolean {
  const clean = urlPath.split("?")[0] ?? "";
  if (clean.includes("..") || !clean.startsWith("/api/") || clean.includes("//")) return false;
  return ALLOWED.some(([m, re]) => m === method.toUpperCase() && re.test(clean));
}