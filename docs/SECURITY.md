# Security model

## MVP guarantees
- Server binds to `127.0.0.1` by default.
- No arbitrary shell execution endpoint exists.
- No arbitrary file-write endpoint exists.
- CLI provider adapters are disabled unless `HACC_ALLOW_CLI=true`.
- CLI processes use `spawn` with `shell:false`. This is not a sandbox: the CLI keeps its own filesystem/network permissions.
- Project roots must be explicitly allowlisted (`HACC_ALLOWED_PROJECT_ROOTS`).
- Project file context is not automatically loaded or sent to model providers.
- Approval records are audit records only; they do not execute code.
- Local API requests must present the session token (`X-HACC-Token` header); the server rejects requests with a foreign `Host` header (DNS-rebinding guard).
- The controlled executor is **off by default** (`HACC_EXECUTOR=off`) and must be opted in manually.

## Controlled executor (0.2.3)
The executor creates a disposable git worktree outside the project checkout, captures a scoped diff, and only touches the project tree after an explicit diff approval.

- **This is an isolated worktree with a review gate, not a sandbox.** Worktree isolation isolates *repo state*, not *processes*: anything running inside the worktree still has the OS user's privileges (filesystem, network). OS-level isolation (separate user, Windows Sandbox, VM) is a separate future item.
- The API token is written to `<dataDir>/api-token` (mode `0600`) and is readable by any process running as the same OS user. Accepted for a local tool; do not share the machine with untrusted processes.
- `apply` additionally requires `HACC_EXECUTOR=apply`, a diff approval no older than 15 minutes, and re-validation at apply time (clean tree, unchanged HEAD, matching diff hash). Enable it only after working through the checklist in the implementation guide §4.8.
- Git commands always run via `server/executor/git.ts` with `spawn` and `shell:false`; project git hooks are never executed by capture/apply operations.
- Every prepare/capture/apply/discard/expire step writes an `audit_events` row; stale worktrees are expired and discarded automatically.

## Limitations
This is a local developer tool, not a hardened multi-user service. The session token protects the local API from foreign web pages, but there is no multi-user authentication. Do not bind to `0.0.0.0`, expose the port, or use it on an untrusted network.

API keys are read from `.env`; keep it out of Git. Provider output is untrusted: review commands before pasting them into a terminal.

## Future executor requirements
A component that edits files must:
1. Revalidate the approval hash and scope.
2. Resolve every path under an allowlisted project root and reject symlink/reparse-point escapes.
3. Use a command allowlist and spawn without a shell.
4. Work in a disposable Git worktree.
5. Show a diff and require fresh human approval before applying or merging.
6. Audit every operation and support rollback.

## MCP safety
The app does not read, write, merge or patch existing Antigravity MCP configuration. Integration happens only through a separate, reviewed plugin (see [maestro.md](maestro.md)).
