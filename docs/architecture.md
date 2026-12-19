# Architecture

Local-first, analysis-first orchestration for AI coding agents. This document covers scope, components and design decisions. For setup see the [README](../README.md); for the threat model and executor requirements see [security.md](security.md).

## 1. Purpose

The app is a reusable control plane for AI coding agents. It is independent of the project being developed (CRM, web app, API, desktop software, …) and never becomes a runtime dependency of it. It runs as a separate local developer tool.

Responsibilities are kept apart:

- Dashboard and user interaction
- Task orchestration and agent role definitions
- Provider adapters (API and CLI)
- Persistence and audit
- Approval and execution policy
- IDE integrations

## 2. MVP scope

Included: React + TypeScript dashboard, Express + TypeScript API, SQLite via `sql.js`, four analysis roles, Anthropic / OpenAI-compatible / CLI (Claude, Codex, Qwen) / mock providers, approval records and audit trail.

Not included yet: Antigravity webview/extension package, automatic control of Roo Code or Cline chat windows, verified Maestro runtime adapter, project indexing, streaming responses, an executor that edits files, multi-user authentication.

The dashboard is a local web app, **not** an embedded IDE panel. A later IDE bridge can host the same UI without changing the backend.

## 3. Components

```text
Dashboard (React, :5173)
        |
        v
API (Express, 127.0.0.1:4317)
        |
        +-- Orchestrator --- Analyst · Researcher · Architect · Reviewer
        |
        +-- Provider adapters --- Anthropic · OpenAI-compatible · CLI (opt-in) · Mock
        |
        +-- Approvals / audit
        |
        +-- SQLite (sql.js)  ->  data/hacc.sqlite
```

| Path | Role |
|---|---|
| `src/` | React dashboard |
| `server/agents/` | Role definitions and system prompts |
| `server/providers/` | One adapter per provider behind a common interface |
| `server/orchestrator.ts` | Task and agent-run lifecycle |
| `server/routes.ts` | HTTP API |
| `server/security.ts` | Path allowlist and safe-path helpers |
| `server/schema.sql` | SQLite schema (single source of truth) |

## 4. Controlled execution

1. Agents receive the task text, not arbitrary project access.
2. Analysis agents cannot write source files.
3. The API exposes no shell or file-write endpoint.
4. An approval stores a plan hash, scope and decision in SQLite.
5. An approval is an audit record only; it never triggers execution.

A future executor must be a separate component. Its requirements are listed in [security.md](security.md#future-executor-requirements).

## 5. Antigravity and Maestro

Maestro is an optional, separately installed Antigravity plugin; see [maestro.md](maestro.md). Antigravity integration is a later phase:

1. Thin IDE extension/webview shell.
2. Load or bundle the same dashboard UI.
3. Talk to the backend over localhost HTTP/IPC with explicit origin validation.
4. Never modify existing MCP config files; register an MCP server only through a user-reviewed plugin manifest.

Roo Code and Cline chat windows are not automated through UI clicks. Use provider APIs, CLIs or documented extension APIs.

## 6. Roadmap

| Version | Scope |
|---|---|
| 0.1 | Local dashboard, task/agent records, API/CLI providers, approvals |
<<<<<<< HEAD
| 0.2 | Streaming, multi-turn chat, provider/model selection per agent |
| 0.3 | Explicit project context selection and safe read-only indexing |
| 0.4 | Verified Maestro adapter and workflow visualization |
| 0.5 | Antigravity webview/extension bridge |
| 0.6 | Isolated executor, Git worktree, patch preview and rollback |
=======
| 0.2.0 | Foundation: host guard, API token auth, DB migrations, feature flags |
| 0.2.1 | Antigravity webview/extension bridge |
| 0.2.2 | Maestro state-directory bridge |
| 0.2.3 | Controlled executor: isolated git worktree with diff review gate (default off) |
| 0.3+ | Streaming, multi-turn chat, provider/model selection, OS-level isolation research |
>>>>>>> ffe4f0a (Initial release: AAGIO MVP 0.2.0)
| 1.0 | Hardened security, extension compatibility matrix, stable release |
