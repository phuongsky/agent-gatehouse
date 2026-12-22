# Security model

- Binds to 127.0.0.1; Host header allowlist; every `/api` route except `/health` needs `X-HACC-Token` (`data/api-token`).
- CLI providers are off (`HACC_ALLOW_CLI=false`); enabling gives the child process your OS permissions.
- Executor levels: `off` (default) | `dry-run` | `worktree` | `apply`. Source is never written automatically.
- Agents write only into a git worktree. **A worktree is isolation for the diff, not a process sandbox**: an agent running as a CLI still has your OS permissions.
- Git runs with `shell:false`, hooks disabled, fsmonitor off, ext protocol off.
- Packages reject absolute/`..`/drive paths, `.git`, `.env*`, keys, `.github/workflows/`, symlinks, submodules, duplicates (case-insensitive) and out-of-scope files.
- Diff approval is bound to the SHA-256 of the diff; merge needs a second request carrying the same hash. A diff approval cannot be reused as a plan approval.
- Not implemented: running tests/builds (they execute agent-authored code), Windows-specific hardening beyond path rules.
