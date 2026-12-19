# MVP test plan

## 1. Install and start
- Install Node.js 20.11+ and Git.
- Copy `.env.example` to `.env`.
- Set `HACC_ALLOWED_PROJECT_ROOTS` to a dedicated test folder, for example `C:\HACC-Sandbox`.
- Run `npm install`, then `npm run dev`.
- Open `http://127.0.0.1:5173`.

## 2. Demo mode
- Create a task.
- Run Analyst with the `mock` provider (the dashboard automatically selects an available provider; with no API keys, mock is the available provider).
- Confirm the result contains `[DEMO MODE`.
- Confirm task and agent run are stored in `data/hacc.sqlite`.

## 3. API smoke tests (PowerShell)
```powershell
Invoke-RestMethod http://127.0.0.1:4317/api/health
Invoke-RestMethod http://127.0.0.1:4317/api/agents
Invoke-RestMethod http://127.0.0.1:4317/api/providers
```

## 4. Controlled execution checks
- Confirm there is no `/execute`, `/shell` or arbitrary write route.
- Create an approval from the dashboard.
- Confirm approval response says it does not execute code.
- Confirm project files are unchanged.
- Confirm CLI adapters are unavailable while `HACC_ALLOW_CLI=false`.

## 5. MCP non-interference
- Before install, calculate SHA256 of the existing Antigravity MCP config.
- Install and run HACC.
- Calculate SHA256 again.
- Values must match. HACC does not write MCP configuration.

## 6. Public repository checks
- Ensure `.env`, `data/`, databases, API keys, project paths and personal information are not committed.
- Run `npm run typecheck`, `npm test`, `npm run build`.
- Review dependency licenses and upstream Maestro license/commit before distributing a bundled integration.
