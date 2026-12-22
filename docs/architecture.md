# Architecture

HACC is a local-first service (Express on 127.0.0.1:4317, SQLite via sql.js in `data/hacc.sqlite`) with a React dashboard (:5173) and an optional Antigravity/VS Code webview extension that proxies the same API.

```
Dashboard / Antigravity webview ──► /api (token + Host check) ──► orchestrator ──► providers (API or opt-in CLI)
                                            ├─► /api/executions  (controlled executor, git worktree)
                                            └─► /api/maestro     (read-only state-directory bridge)
```

## Controlled executor lifecycle

1. A plan approval (`kind='plan'`) is approved by the user.
2. `POST /api/executions {approvalId}` creates a worktree at the project's HEAD (`prepared`).
3. The agent submits an execution package: `POST /api/executions/:id/package`. It is validated (schema, expiry, protected and traversal paths, symlinks, size, scope ⊆ approved files, baseCommit) and applied inside the worktree only, once.
4. `POST /:id/capture` hashes the diff and creates a `kind='diff'` approval.
5. The user approves with `diffSha256` equal to that hash (`/api/approvals/:id/decision`).
6. `POST /:id/apply {confirmDiffHash}` is a separate, explicit merge (`HACC_EXECUTOR=apply` only): clean tree, HEAD == base, tip and hash re-checked, then `merge --ff-only`.

## 6. Roadmap

- Checks (typecheck/test/build) as opt-in, allowlisted, skipped for config-touching packages.
- `apply_unified_diff` operations with a vetted patch engine.
- Publish approved work to a branch instead of the current checkout.
- Maestro adapter once the state schema is verified against a real session.
