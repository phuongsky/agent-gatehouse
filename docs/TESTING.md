# Testing

## Automated
```bash
npm run typecheck
npm test
npm run build
```

## Manual smoke test (demo mode)
1. `cp .env.example .env`, set `HACC_ALLOWED_PROJECT_ROOTS` to a dedicated sandbox folder, then `npm run dev`.
2. Open http://127.0.0.1:5173, create a task and run Analyst. With no API keys the `mock` provider is used; the result contains `[DEMO MODE`.
3. Confirm the task and run are stored in `data/hacc.sqlite`.
4. API checks:
   ```bash
   curl http://127.0.0.1:4317/api/health
   curl http://127.0.0.1:4317/api/agents
   curl http://127.0.0.1:4317/api/providers
   ```
   (PowerShell: `Invoke-RestMethod <url>`; or run `scripts/health-check.ps1`.)

## Controlled-execution checks
- No `/execute`, `/shell` or arbitrary write route exists.
- Creating an approval from the dashboard does not execute anything and leaves project files unchanged.
- CLI adapters are unavailable while `HACC_ALLOW_CLI=false`.

## MCP non-interference
Hash the existing Antigravity MCP config before and after installing and running the app. The hashes must match.

## Before publishing / releasing
- `.env`, `data/`, databases, logs, API keys and personal paths are not tracked.
- Typecheck, tests and build pass.
- Dependency licenses reviewed; any Maestro dependency pinned to a reviewed commit/tag.
- Screenshots come from the real running dashboard.
- Do not claim Roo/Cline UI control or embedded Antigravity support until implemented and tested.
