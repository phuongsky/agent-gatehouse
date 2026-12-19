# Security model

## MVP guarantees
- Server binds to `127.0.0.1` by default.
- No arbitrary shell execution endpoint exists.
- No arbitrary file-write endpoint exists.
- CLI provider adapters are disabled unless `HACC_ALLOW_CLI=true`.
- CLI processes use `spawn` with `shell:false`.
- Project roots must be explicitly allowlisted.
- Project file context is not automatically loaded or transmitted to model providers.
- Approval records are audit records only; they do not execute code.

## Important limitations
This MVP is a local developer tool, not a hardened multi-user service.
There is no authentication or CSRF protection intended for network exposure. Do not bind to `0.0.0.0`, expose the port, or use it on an untrusted network.
API credentials are read from `.env`; keep `.env` out of Git.
Provider output is untrusted. Do not paste commands into a terminal without reviewing them.
CLI tools may have their own filesystem/network permissions. `HACC_ALLOW_CLI=true` is a deliberate opt-in, not a sandbox.
A future executor must:
1. Revalidate approval hash and scope.
2. Resolve every file path under an allowlisted project root.
3. Reject symlinks/reparse-point escapes.
4. Use a command allowlist and spawn without a shell.
5. Prefer a disposable Git worktree.
6. Show a diff and require fresh approval before applying.
7. Audit every operation and support rollback.

## MCP safety
HACC does not read, write, merge, or patch existing Antigravity MCP configuration files. The MVP has no MCP installer. Integration should be performed as a separate, reviewed Antigravity plugin after verifying the current plugin manifest contract.
