# Maestro integration

HACC uses Maestro as an optional, separately installed workflow plugin. HACC remains the owner of its own SQLite tasks, provider configuration and approval records.

## Install into Antigravity (explicit opt-in)

From the repository root:

```powershell
.\scripts\install-maestro.ps1
```

Review the upstream repository first:
https://github.com/josstei/maestro-orchestrate

The script invokes:

```powershell
agy plugin install https://github.com/josstei/maestro-orchestrate/tree/main/antigravity
```

This installs a separate Antigravity plugin. It does not patch the existing global `mcp_config.json` file. The Maestro plugin carries its own plugin-scoped `mcp_config.json`, hooks and skills. Restart Antigravity and verify with `agy plugin list`.

Useful entry points:
- `/maestro:orchestrate`
- `/maestro:review-code`
- `/maestro:status`
- `/maestro:security-audit`

## Runtime compatibility warning

The upstream Antigravity runtime documentation says the Antigravity CLI and app share the plugin format, but also notes that custom subagents are not yet executed by the Antigravity IDE itself in the documented runtime. Verify the behavior in the installed IDE build before depending on parallel delegation.

Sources:
- https://github.com/josstei/maestro-orchestrate/tree/main/antigravity
- https://github.com/josstei/maestro-orchestrate/blob/main/docs/runtime-antigravity.md

## HACC boundary

- Maestro plugin is optional; HACC runs without it.
- HACC does not silently invoke `/maestro:execute`.
- Maestro output is untrusted input and cannot bypass HACC approval.
- HACC approval records are not automatically synchronized to Maestro.
- Do not install unpinned third-party updates in production without reviewing the release/commit.

## Adapter contract (planned)

```ts
interface MaestroWorkflowAdapter {
  createWorkflow(task: { id: string; title: string; request: string }): Promise<{ workflowId: string }>;
  getWorkflow(workflowId: string): Promise<unknown>;
  cancelWorkflow(workflowId: string): Promise<void>;
}
```

Keep Maestro data separate from approvals. Maestro must never be able to call an executor directly.
