# HERO Agent Command Center (HACC)

Local-first, controlled multi-agent orchestration dashboard for AI coding workflows.

HACC is designed to work alongside Antigravity IDE and other coding environments. It keeps orchestration, provider configuration, task state and approvals outside the target project.

## Features in this MVP
- React dashboard with task creation and agent result panels.
- Four analysis-only specialist roles: Analyst, Researcher, Architect, Reviewer.
- Hybrid provider adapters: Anthropic Messages API, OpenAI-compatible API, optional CLI adapters, and deterministic mock mode.
- SQLite persistence using `sql.js` (no native SQLite build tool required).
- Controlled mode: no arbitrary shell endpoint and no arbitrary project file-write endpoint.
- PowerShell installer and health check.
- Optional Maestro Antigravity plugin installer (explicit opt-in); HACC task/session synchronization is not implemented yet.

## Requirements
- Windows 11
- Node.js 20.11 or newer
- npm
- Git (recommended)
- No Docker
- No SQL Server

## Quick start
```powershell
git clone https://github.com/YOUR-ORG/hero-agent-command-center.git
cd hero-agent-command-center
Copy-Item .env.example .env
notepad .env
npm install
npm run dev
```
Open:
- Dashboard: http://127.0.0.1:5173
- API health: http://127.0.0.1:4317/api/health

Set `HACC_ALLOWED_PROJECT_ROOTS` in `.env` before registering any project. Example:
`HACC_ALLOWED_PROJECT_ROOTS=C:\HACC-Sandbox;D:\Projects`

The MVP dashboard does not yet automatically index project files. Agent prompts receive the task text only.

## PowerShell installer
```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\install.ps1
```
Or install to another directory:
```powershell
.\scripts\install.ps1 -InstallPath "C:\Tools\HERO-Agent-Command-Center"
```

## Provider setup
- Demo: `mock` is always available; no API key needed.
- Anthropic: set `ANTHROPIC_API_KEY` and optionally `ANTHROPIC_MODEL`.
- OpenAI-compatible: set `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`.
- CLI: install the CLI separately, review its permissions, then set `HACC_ALLOW_CLI=true`. CLI execution is opt-in and may grant the child process its own filesystem/network access.

Do not commit `.env`.

## Security and execution boundary
MVP is analysis-first. It deliberately does not provide an arbitrary code execution or file-writing API. Approval records are audit records only; they do not authorize a hidden executor. The actual code-editing stage should be implemented as a separate, reviewed Antigravity bridge using a disposable Git worktree and explicit diff approval.

The service binds to `127.0.0.1`. Do not expose it to a LAN or the public internet.

## Maestro
See [`maestro/README.md`](maestro/README.md). Run `scripts/install-maestro.ps1` to install the separate upstream Antigravity plugin after reviewing it. HACC does not bundle Maestro or modify the existing global MCP config. HACC-to-Maestro task synchronization is not implemented in this MVP.

## Documentation
- [Implementation guide](HACC-IMPLEMENTATION-GUIDE.md)
- [Security model](docs/SECURITY.md)
- [Testing](docs/TESTING.md)
- [SQLite schema](db/schema.sql)

## Roadmap
1. Provider streaming and richer chat sessions.
2. Project context indexing with explicit per-task file selection.
3. Verified Maestro adapter pinned to a release.
4. Antigravity plugin/webview bridge.
5. Isolated executor in Git worktree with command allowlist, patch review and rollback.
6. Authentication and hardened local IPC if multi-user/network use is required.

## License
MIT. Third-party tools and dependencies retain their own licenses. Maestro is not bundled as executable code in this MVP.
