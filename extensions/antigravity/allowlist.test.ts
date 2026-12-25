import { describe, expect, it } from "vitest";
import { isAllowed } from "./src/allowlist";

describe("extension allowlist", () => {
  it.each([
    ["GET", "/api/health"], ["GET", "/api/tasks"], ["GET", "/api/tasks/abc-123/runs"],
    ["GET", "/api/executions"], ["GET", "/api/executions/abc-123"],
    ["GET", "/api/maestro/sessions"], ["GET", "/api/approvals"], ["GET", "/api/audit"],
    ["POST", "/api/tasks"], ["POST", "/api/projects/pick"], ["POST", "/api/projects/register"], ["POST", "/api/tasks/abc/run-agent"], ["POST", "/api/tasks/abc/context-preview"],
    ["POST", "/api/tasks/abc/approval"], ["POST", "/api/approvals/xyz/decision"],
    ["POST", "/api/executions"], ["POST", "/api/executions/abc/capture"], ["POST", "/api/executions/abc/package"],
    ["POST", "/api/executions/abc/apply"], ["POST", "/api/executions/abc/discard"],
    ["POST", "/api/tasks/abc/link-maestro"],
    ["GET", "/api/tasks/abc/runs?page=2"], ["GET", "/api/tasks/abc/export?diff=1"], ["GET", "/api/tasks/abc/runs/r1/export"], ["GET", "/api/export/info"], ["GET", "/api/skills?taskId=a"], ["GET", "/api/skills/preview?id=user:agh:x"], ["GET", "/api/tasks/abc/skills"], ["POST", "/api/tasks/abc/skills"], ["POST", "/api/export/save"], ["POST", "/api/export/pick-folder"], ["GET", "/api/maestro/sessions/refs"],
  ])("allows %s %s", (m, p) => expect(isAllowed(m, p)).toBe(true));

  it.each([
    ["DELETE", "/api/tasks/abc"], ["GET", "/api/session"],
    ["POST", "/api/tasks/abc/run"], ["GET", "/api/executions/abc/../../secret"],
    ["POST", "/api/admin"], ["GET", "/api/export/save"], ["DELETE", "/api/tasks/abc/skills"], ["POST", "/api/skills"], ["POST", "/api/export/../x"], ["DELETE", "/api/export/save"], ["GET", "/api/../secret"],
  ])("blocks %s %s", (m, p) => expect(isAllowed(m, p)).toBe(false));
});