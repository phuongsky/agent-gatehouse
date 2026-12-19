# HERO Agent Command Center (HACC)
## Implementation Guide · MVP 0.1.0

**Repository:** `hero-agent-command-center`  
**Runtime:** Windows 11 · Node.js 20.11+ · npm  
**Deployment:** Localhost only · No Docker · No SQL Server  
**Mode:** Hybrid providers · Embedded-ready dashboard · Controlled execution

---

## 1. Purpose

HACC is a reusable orchestration control plane for AI coding agents. It is independent of the application being developed and can be used with CRM, web applications, APIs, desktop software or other repositories.

The target architecture separates:
- Dashboard and user interaction.
- Task orchestration and agent role definitions.
- Provider adapters (API and CLI).
- Persistence and audit.
- Approval and execution policy.
- IDE integrations.

HACC must not become a dependency of the target application's runtime. It runs as a separate local developer tool.

## 2. MVP scope and honest limitations

Included:
- React + TypeScript dashboard.
- Express + TypeScript API.
- SQLite persistence with `sql.js`.
- Analyst, Researcher, Architect and Reviewer roles.
- Anthropic Messages API adapter.
- OpenAI-compatible Chat Completions adapter.
- Optional Claude, Codex and Qwen CLI adapters.
- Mock provider for offline smoke testing.
- Approval records and audit trail.
- PowerShell install/start/health scripts.
- Maestro integration boundary and adapter contract.

Not yet included:
- Actual Antigravity Webview/extension package.
- Automatic control of Roo Code or Cline extension chat windows.
- Verified Maestro runtime adapter.
- Automatic source indexing or project context transfer.
- Streaming token-by-token responses.
- Executor capable of modifying project files.
- Multi-user authentication.

The dashboard is a local web app. It is **not yet an Antigravity Webview/embedded panel**. The later IDE bridge can host the same UI without changing the backend. This is an explicit MVP limitation, not a completed feature.

## 3. Architecture

```text
HACC Dashboard (React)
        |
        v
HACC API (Express, localhost)
        |
        +---- Task Orchestrator
        |       +---- Analyst
        |       +---- Researcher
        |       +---- Architect
        |       +---- Reviewer
        |
        +---- Provider Adapters
        |       +---- Anthropic Messages API
        |       +---- OpenAI-compatible API
        |       +---- CLI adapters (opt-in)
        |       +---- Mock provider
        |
        +---- Approval / Audit
        |
        +---- SQLite (sql.js)
```

Maestro is an optional, separately installed Antigravity plugin. HACC owns its own task and approval state. Third-party workflow output is untrusted and cannot bypass HACC policy. The current MVP does not yet synchronize HACC task records with Maestro session records.

## 4. Directory layout

```text
hero-agent-command-center/
├── db/
│   └── schema.sql
├── docs/
│   ├── SECURITY.md
│   └── TESTING.md
├── maestro/
│   └── README.md
├── scripts/
│   ├── install.ps1
│   ├── start.ps1
│   └── health-check.ps1
├── server/
│   ├── agents/
│   │   └── definitions.ts
│   ├── providers/
│   │   ├── types.ts
│   │   ├── mock.ts
│   │   ├── anthropic.ts
│   │   ├── openai.ts
│   │   ├── cli.ts
│   │   └── index.ts
│   ├── config.ts
│   ├── db.ts
│   ├── orchestrator.ts
│   ├── routes.ts
│   ├── security.ts
│   └── index.ts
├── src/
│   ├── App.tsx
│   ├── main.tsx
│   └── style.css
├── .env.example
├── .gitignore
├── index.html
├── package.json
├── tsconfig.server.json
├── vite.config.ts
└── README.md
```

## 5. Installation on Windows 11

### 5.1 Prerequisites

Install Node.js 20.11+ and Git. Open a new PowerShell session and verify:

```powershell
node --version
npm --version
git --version
```

### 5.2 Install

Extract the ZIP, then run:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\install.ps1 -InstallPath "C:\Tools\HERO-Agent-Command-Center"
```

The installer copies files, creates `.env` from `.env.example` if absent and installs npm dependencies. It does not edit Antigravity settings, MCP configuration or any CRM file.

### 5.3 Configure

Edit:

```powershell
notepad C:\Tools\HERO-Agent-Command-Center\.env
```

Set allowed project roots, for example:

```dotenv
HACC_HOST=127.0.0.1
HACC_PORT=4317
HACC_DATA_DIR=./data
HACC_ALLOWED_PROJECT_ROOTS=C:\HACC-Sandbox;D:\Projects
HACC_ALLOW_CLI=false
```

Use a dedicated test folder initially. Do not allow the entire system drive as a project root.

### 5.4 Start

```powershell
cd C:\Tools\HERO-Agent-Command-Center
npm run dev
```

Open `http://127.0.0.1:5173`.

## 6. Provider configuration

### 6.1 Mock

The mock provider is always available and does not call a model. Use it to test the full task lifecycle without credentials.

### 6.2 Anthropic Messages API

```dotenv
ANTHROPIC_BASE_URL=https://api.anthropic.com
ANTHROPIC_API_KEY=your_key
ANTHROPIC_MODEL=claude-sonnet-4-5
```

For a compatible gateway, set the base URL only if it implements the Anthropic Messages API contract.

### 6.3 OpenAI-compatible API

```dotenv
OPENAI_BASE_URL=https://your-gateway.example/v1
OPENAI_API_KEY=your_key
OPENAI_MODEL=your-model
```

The adapter expects `POST {baseUrl}/chat/completions` and the standard `choices[0].message.content` response shape. A custom gateway may require a dedicated adapter.

### 6.4 CLI providers

CLI adapters are disabled by default. After installing and testing the respective CLI:

```dotenv
HACC_ALLOW_CLI=true
```

The adapter invokes a fixed executable with `shell:false`. This is not a sandbox: the CLI process may still access files and networks according to its own permissions. Keep CLI providers disabled until reviewed.

## 7. Controlled execution

The MVP uses a conservative interpretation of controlled execution:

1. Agents receive the task text, not arbitrary project access.
2. Analysis agents cannot write source files through HACC.
3. The API exposes no arbitrary shell or file-write endpoint.
4. An approval stores a plan hash, scope and decision in SQLite.
5. Approval is an audit decision only; it does not secretly trigger execution.

A future executor must be a separate component. It should:
- Work in a disposable Git worktree.
- Revalidate approval against the exact plan hash and file list.
- Reject paths outside the registered project root, including symlink/reparse-point escapes.
- Use a command allowlist and `spawn` without a shell.
- Present a diff before applying.
- Require a fresh human approval before merge or copy-back.
- Log every action and support rollback.

## 8. Maestro integration

Maestro is not bundled as source or executed by the HACC backend. It can be installed as a separate Antigravity plugin through the opt-in `scripts/install-maestro.ps1` script. The script uses the upstream plugin installer; review upstream code and verify IDE compatibility before use.

Integration contract:

```ts
interface MaestroWorkflowAdapter {
  createWorkflow(task: { id: string; title: string; request: string }): Promise<{ workflowId: string }>;
  getWorkflow(workflowId: string): Promise<unknown>;
  cancelWorkflow(workflowId: string): Promise<void>;
}
```

Keep Maestro's data separate from HACC approvals. Maestro must never be able to call the executor directly.

Upstream: https://github.com/josstei/maestro-orchestrate

Install (explicit opt-in):

```powershell
.\\scripts\\install-maestro.ps1
```

The plugin has its own plugin-scoped MCP configuration and does not require HACC to modify the existing global MCP file. The upstream runtime documentation currently notes that custom subagent execution in the Antigravity IDE differs from CLI/app behavior; validate the exact IDE build.

## 9. Antigravity integration

MVP dashboard runs at localhost and can be opened in a browser. It is intentionally not yet packaged as an Antigravity extension because an extension/Webview manifest and supported bridge must be verified against the installed Antigravity build.

Next integration phase:
1. Build a thin IDE extension/Webview shell.
2. Load or bundle the same dashboard UI.
3. Communicate with HACC backend through localhost IPC/HTTP.
4. Add explicit origin and request validation.
5. Do not modify existing MCP config files.
6. Register a separate MCP server only if required and only through a user-reviewed plugin manifest.

Roo Code and Cline extension chat windows are not automated through UI clicks. Use provider APIs/CLIs or documented extension APIs.

## 10. Testing

```powershell
npm run typecheck
npm test
npm run build
```

Run API checks:

```powershell
Invoke-RestMethod http://127.0.0.1:4317/api/health
Invoke-RestMethod http://127.0.0.1:4317/api/agents
Invoke-RestMethod http://127.0.0.1:4317/api/providers
```

Create a task in the dashboard and run an agent. With no credentials configured, the mock provider is selected.

For MCP non-interference, hash the existing Antigravity MCP file before and after installation. The hashes must remain identical.

## 11. Public GitHub release checklist

Before publishing:
- Replace repository clone URL in README.
- Review dependency licenses.
- Run typecheck, tests and production build.
- Ensure `.env`, `data/`, databases, logs, API keys and personal paths are not tracked.
- Add screenshots only after capturing the actual running dashboard.
- Pin any Maestro dependency to a reviewed commit/tag.
- Add `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` and GitHub issue templates.
- Do not claim direct Roo/Cline UI control or embedded Antigravity support until those integrations exist and pass tests.

## 12. Roadmap

| Version | Scope |
|---|---|
| 0.1 | Local dashboard, task/agent records, API/CLI providers, approvals |
| 0.2 | Streaming, multi-turn chat, provider/model selection per agent |
| 0.3 | Explicit project context selection and safe read-only indexing |
| 0.4 | Verified Maestro adapter and workflow visualization |
| 0.5 | Antigravity Webview/extension bridge |
| 0.6 | Isolated executor, Git worktree, patch preview and rollback |
| 1.0 | Hardened security, extension compatibility matrix, public stable release |

---

**Important:** This MVP is a usable orchestration foundation, not a fully autonomous coding platform. It deliberately prioritizes safe analysis and transparent approvals over giving multiple agents unrestricted access to a developer's machine.
