# Agent Gatehouse

**Local-first dashboard to orchestrate Claude, GPT and CLI coding agents. Analysis first; human approval and an audit trail before anything touches your code.**

Four specialist agents (Analyst, Researcher, Architect, Reviewer) analyse a task through the providers you choose. Nothing is executed and no project file is written; approvals are recorded for audit. Works alongside Antigravity IDE or any other coding environment, and keeps its state outside your project.

<!-- TODO: add a screenshot or GIF of the running dashboard here (docs/assets/dashboard.png). -->

## Why
- **Safe by construction:** no shell endpoint, no file-write endpoint, CLI adapters off by default, loopback-only server.
- **Bring your own model:** Anthropic Messages API, any OpenAI-compatible gateway, Claude / Codex / Qwen CLI, or an offline `mock` provider.
- **Local & portable:** one Node process plus an embedded SQLite file (`sql.js`; no native build, no Docker, no database server).
- **Auditable:** tasks, agent runs, approvals (with plan hash and scope) and events are all stored locally.

## Quick start
Requires Node.js 20.11+.

```bash
git clone https://github.com/phuongsky/agent-gatehouse.git
cd agent-gatehouse
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
npm install
npm run doctor     # optional: checks Node, git, dependencies and Windows file locks
npm run dev
```

- Dashboard: http://127.0.0.1:5173
- API health: http://127.0.0.1:4317/api/health

With no API keys configured the `mock` provider is used, so you can try the full task lifecycle immediately. Set `HACC_ALLOWED_PROJECT_ROOTS` in `.env` before registering a real project.

## Providers
| Provider | Configure |
|---|---|
| Mock (demo) | always available |
| Anthropic | `ANTHROPIC_API_KEY`, optional `ANTHROPIC_MODEL` |
| OpenAI-compatible | `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL` |
| CLI (claude / codex / qwen) | install the CLI, review its permissions, set `HACC_ALLOW_CLI=true` |

Never commit `.env`. CLI execution is opt-in and gives the child process its own filesystem/network access; see [security](docs/security.md).

## Antigravity webview panel (optional)

Open the dashboard inside the Antigravity IDE as a webview panel:

The `.vsix` is not committed (it is a build artifact), so build it first:

```bash
npm install
npm run package:ext      # builds server + dashboard + extension, writes extensions/antigravity/agent-gatehouse-<version>.vsix
```

Install it with either method:

- **From the UI (works everywhere):** in Antigravity press `Ctrl+Shift+P` → **Extensions: Install from VSIX…** → pick the file.
- **From a terminal:** `antigravity --install-extension extensions/antigravity/agent-gatehouse-<version>.vsix` (the IDE's shell command must be on your PATH). Do not use `agy`: that is the Antigravity agent CLI and has no `--install-extension`.

Then restart Antigravity and run **Agent Gatehouse: Open Dashboard** (or **Open in Browser** as fallback). If the server stores its token outside the project directory, set the `gatehouse.dataDir` setting so the extension can read `api-token`. The extension proxies requests through an allowlist of API endpoints; anything else gets a 403.

## Maestro state bridge (optional, 0.2.2)

Set `HACC_MAESTRO_STATE_DIR` and `HACC_ALLOWED_MAESTRO_ROOTS` (semicolon-separated folders that may be read) to enable the read-only bridge; without both, it rejects everything. See [Maestro docs](docs/maestro.md#state-directory-bridge-022-infrastructure-only).

## Status
This is an MVP. Agent prompts receive only the task text; project files are not indexed yet. The controlled executor (off by default) edits files only inside a git worktree via a validated execution package and merges only a diff you approved by hash; it does not run tests or shell commands, and a worktree is not a process sandbox. There is no streaming yet. See the [roadmap](docs/architecture.md#6-roadmap).

## Docs
- [Architecture & roadmap](docs/architecture.md)
- [Security model](docs/security.md)
- [Testing](docs/testing.md)
- [Maestro (optional Antigravity plugin)](docs/maestro.md)
- Schema: [`server/schema.sql`](server/schema.sql)

## Contributing
Run `npm run typecheck && npm test && npm run build` before opening a PR.

## License
MIT. Third-party tools and dependencies keep their own licenses.

### Live vs bundled dashboard

By default (`gatehouse.mode = live`) the panel embeds the dashboard served by your running backend (`http://127.0.0.1:4317` after `npm run build`, otherwise the Vite dev server on `:5173`), so after `git pull` + restart the IDE shows the new UI **without reinstalling the extension**. If the backend is not running the panel says so and offers Retry. Set `gatehouse.mode = bundled` to use the copy packaged inside the `.vsix` instead. Reinstall the `.vsix` only when the extension itself changes.

## Project context (how agents see your code)

If a task belongs to a project (pick one in *New task*), HACC sends project context **by default** (untick to send only your text; a task without a project sends no files and the UI warns you). **Preview** shows exactly which files would be sent without calling any model. HACC sends the agent a read-only snapshot: the file tree, `README.md`/`package.json`, the files you list, and — with **Auto-pick** on (default) — the files most related to your request. Auto-pick is a local keyword search over file names and contents (diacritics-insensitive, camelCase aware; files you name literally, like `src/App.tsx`, win; tests and docs rank lower; files over 40 KB are sent as excerpts around the matches). It makes no model call and nothing leaves your machine until the chosen provider is called. It is a single pass: unlike an IDE agent it cannot open more files on its own, so for precise questions name the files or paths in the request. Limits: 20 files / 120 KB; secrets, lockfiles, `node_modules` and symlinks are never included.

### Letting the agent open files itself (Anthropic, OpenAI-compatible)

Tick **Let the agent open more files itself** and, when the agent runs on the Anthropic or OpenAI-compatible provider (any gateway that supports `tools` on `/chat/completions`), it gets three read-only tools — `list_dir`, `search`, `read_file` — and can explore the project in a loop like an IDE agent, after receiving the snapshot above. Guards: confined to the project folder (symlinks, `..`, absolute paths, `.env`/keys/CI files refused), at most 12 tool calls and ~200 KB of returned data per run, 400 lines per read, no write tools, no shell, no network. Every call is written to the audit log and listed at the end of the agent's answer. CLI and demo providers — and gateways/models that reject tool calling — use the snapshot only; the response says so.

### Letting the agent open files itself (Anthropic)

Tick **Let the agent open more files itself** and, when the agent runs on the Anthropic provider, it gets three read-only tools — `list_dir`, `search`, `read_file` — and can explore the project in a loop like an IDE agent, after receiving the snapshot above. Guards: confined to the project folder (symlinks, `..`, absolute paths, `.env`/keys/CI files refused), at most 12 tool calls and ~200 KB of returned data per run, 400 lines per read, no write tools, no shell, no network. Every call is written to the audit log and listed at the end of the agent's answer. Other providers (OpenAI-compatible, CLI, demo) ignore the option and use the snapshot only; the response says so.

## Adding a project

In the dashboard click **Projects → Add project — choose a folder…**. A native folder dialog opens on your computer; the chosen folder is registered, allowed for agents, and saved to `HACC_ALLOWED_PROJECT_ROOTS` in `.env` automatically (no restart, no manual editing). Drive roots and your whole home folder are refused. The dialog uses PowerShell on Windows, `osascript` on macOS and `zenity`/`kdialog` on Linux, and is only offered when HACC listens on localhost.

## Updating

You never need to clone again. From your existing clone:

```bash
# stop `npm run dev` first (Ctrl+C), then:
npm run update      # git pull --ff-only, npm install, build, rebuild the .vsix
```

Then restart `npm run dev`. If the IDE extension changed, reinstall the printed `.vsix` (**Extensions: Install from VSIX…**) and run **Developer: Reload Window**. Tagged releases (`v*`) also publish a ready-made `.vsix` on the [Releases page](https://github.com/phuongsky/agent-gatehouse/releases), so you can skip building.

## Troubleshooting (Windows)

| Symptom | Cause / fix |
|---|---|
| `EPERM ... unlink ...esbuild.exe` during `npm ci` / `npm install` | A running `npm run dev` (or an editor/antivirus) holds `esbuild.exe`. Press Ctrl+C in the dev terminal, run `taskkill /F /IM esbuild.exe`, then retry. Use `npm install` rather than `npm ci` for local setup (`npm ci` deletes `node_modules` first). |
| `'tsc' is not recognized` | Dependencies are missing or half-deleted after a failed install. Delete `node_modules`, run `npm install`, then `npm run doctor`. |
| `agy: flags provided but not defined: -install-extension` | `agy` is the agent CLI. Install the `.vsix` from the IDE (`Ctrl+Shift+P` -> Extensions: Install from VSIX…). |

## Quick start: the "Run a task" card

1. Open the dashboard, pick a project (or **+ Add project…**), describe what you want, press **Run**.
2. HACC writes a plan (a model reads your project read-only), then a window asks you to **approve the plan and the list of files** the agent may change.
3. An agent works in an isolated copy (Claude Code or Codex CLI if installed and `HACC_ALLOW_CLI=true`; otherwise you get a work order to paste into your IDE agent: Cline, Roo Code, Antigravity…). A second model reviews the result when one is connected.
4. You **approve the result**, then **merge** it. HACC never approves or merges for you.

Whenever something is missing (no model key, executor switched off, merging disabled, no project) the window says exactly what to add to `.env`, with a copy button. A question with no code change (analysis) simply ends after the plan. The sections below (Executor, Chat hub, fan-out, split…) are the manual controls for the same machinery.

## Chat hub (read other agents' conversations)

Gather saved conversations from Claude Code, Codex, Cline, Roo Code, Kilo Code and Antigravity into one list, pick some, and copy them as a single markdown block to paste into another agent.

- **Off by default.** Add `HACC_CHAT_HUB=on` to `.env` and restart. Transcripts are plaintext and may contain secrets.
- **Read-only.** HACC only reads these folders: `~/.claude/projects`, `~/.codex/sessions`, `<editor>/User/globalStorage/{saoudrizwan.claude-dev,rooveterinaryinc.roo-cline,kilocode.kilo-code}/tasks` (VS Code, Cursor, VSCodium, Windsurf, Antigravity), `~/.gemini/antigravity*/brain`.
- **Redaction.** API keys, tokens, private keys and `password=`-style values are masked before anything is shown or copied. This is pattern-based, so review the block before pasting it anywhere.
- **Antigravity:** only its markdown plans/tasks/walkthroughs are read; the raw chat is binary protobuf with no public format.
- Claude Code deletes transcripts after 30 days by default (`cleanupPeriodDays`), so old chats may already be gone.
- Formats are not formally specified and can change between versions; unreadable files are skipped.

## Orchestration: assign work, collect, cross-review

Flow per task: **plan approval → prepare execution (git worktree) → assign to an agent → capture diff → cross-review by another agent → you approve the diff → apply (separate action)**. Agents never write your main tree.

- **Assign to a headless CLI** (Claude Code, Codex): needs `HACC_EXECUTOR=worktree|apply` and `HACC_ALLOW_CLI=true`. HACC starts the CLI inside the worktree, sends the work order through stdin, enforces a timeout, and stores the (redacted) output. Claude Code runs with file tools only (no Bash); Codex runs with `--sandbox workspace-write`. These flags follow each tool's documented non-interactive mode but were not verified against every installed version.
- **Assign to a GUI extension** (Cline, Roo Code, Kilo Code, Antigravity, anything else): extensions have no API for outside control, so HACC prepares the work order and the worktree folder; open that folder in the IDE, paste the order, let the agent edit, then press **Capture diff**. HACC sees any tool's edits because it reads the worktree, not the tool.
- **Collect**: "Show what the agent said" lists Chat hub sessions whose working directory is the worktree (Claude Code and Codex record it; Cline/Roo do not).
- **Cross-review**: pick a provider (ideally another vendor) to review the exact captured diff; the verdict is shown before you approve. Set `HACC_REQUIRE_REVIEW=true` to make a review of that diff mandatory.
- Edits outside the approved file scope are rejected at capture. A worktree is not a process sandbox; see `docs/security.md`.

### Parallel, chained and automatic

- **Parallel (fan-out):** pick an approved plan and up to 4 agents; each gets its own worktree. Compare the candidate diffs and merge one; after that the others are refused because the project HEAD moved. At most `HACC_MAX_PARALLEL` (default 2) agent processes run at once, the rest wait in a queue. Fan-out is the only case where one plan approval backs more than one execution.
- **Chain (handover):** after the first CLI agent, a second one runs in the same worktree and receives the first one's report plus the diff so far (marked as data, not instructions). Up to 4 agents; a failed step stops the chain.
- **Automatic capture:** when the last CLI agent finishes, HACC captures the diff for you (on by default, can be switched off). Capturing only creates a pending diff approval. It never approves or merges. Optionally a provider cross-reviews the captured diff straight away.
- GUI extensions (Cline, Roo Code, Antigravity) cannot be chained or auto-captured; they stay "open the worktree, paste the order, press Capture diff".

### Review that can fix things, and true parallel work

- **Review → fix loop:** choose an auto-review provider and a "fix it" agent. If the reviewer answers `CHANGES` or `BLOCK`, HACC voids the current diff approval, lets the fixer (a headless CLI agent) address the findings in the same worktree, captures a new diff and reviews it again, up to `HACC_MAX_REVISE_ROUNDS` (default 2, max 3). If it is still not approved, it stops and leaves the decision to you. You can also start one fix round by hand ("Let this agent fix the review findings"). Review and fixer text is passed to the agent as data, not instructions. The fixer can only change the approved files.
- **Enforced review:** `HACC_REQUIRE_REVIEW=true` needs a review of the exact diff before you can approve it; `HACC_REQUIRE_REVIEW=passing` additionally needs the newest review to say `APPROVE`.
- **Parallel on one execution (split):** assign different approved files to different CLI agents. Each runs at the same time in its own scratch copy of the worktree (so they can't overwrite each other); results are checked file by file against each agent's own list, copied into the execution's worktree, and the diff is captured as usual. If any agent fails or touches a file that isn't its own, nothing is merged. A chain (A hands over to B) is sequential by nature; use split for independent files and fan-out to compare alternative solutions.

## Hand a result to the next agent(s)

In **Agent results**, press **Hand off…** on a finished result:

- **Pick a part:** select text in the result and add it as a piece, or split the result into sections (by heading, numbered point or paragraph; text before the first heading is not included). Up to 8 pieces per round.
- **Add your own instruction** to each piece, choose who does it (Claude Code, Codex or your IDE agent), optionally list the files it may change, and optionally use the excerpt as the plan itself (skips AI planning).
- Each piece becomes a **separate follow-up task** that goes through Run mode with its own approvals. Nothing runs until you open it and approve its plan. The excerpt is passed to the agent as background data wrapped in tags; your instruction is the authoritative part. Secrets in excerpts are masked.
- If two pieces list the same file you get a warning: each piece has its own isolated copy, but only one change to a file can be merged.
- At the plan approval window you can also type **extra instructions** for the agent. They are added to its work order; they cannot widen the approved file list.

## Export to Markdown (.md)

Every result, task and Hand-off piece can be saved as a `.md` file.

- **Where the button is:** "Export .md" on each agent result, "Export task .md" in the results header, in the Run popup header, in Hand off ("Export pieces as .md") and under a Chat hub bundle.
- **What a task export contains:** request, agent results, approvals, executions (status, base commit, diff hash, allowed files), reviews. Code diffs are included only if you tick "Include code diffs" (each capped at 60,000 characters).
- **Where it goes (your choice):** the HACC exports folder (`data/exports`), a folder you pick or paste (the folder dialog only appears when HACC listens on localhost), a browser download (may be blocked inside the Antigravity/VS Code panel), or the clipboard.
- **Safety:** exports never overwrite (a taken name becomes `name (2).md`), file names are reduced to letters, digits, spaces and `. _ -`, folders such as a drive root, your home folder, `.git`, `.ssh`, `node_modules` and system folders are refused, text that looks like an API key or token is masked, and each file is limited to 2 MB. Exporting reads the database and writes only new `.md` files; it never touches a project's source.

## Skills (SKILL.md)

Agent Gatehouse (AGH) can give your agents the same reusable instruction folders that Claude Code uses.

- **Where it looks (read-only):** `~/.claude/skills/*/SKILL.md`, `<project>/.claude/skills/*/SKILL.md`, `<project>/.agh/skills/*/SKILL.md` and `~/.agh/skills/*/SKILL.md`. Put your own skill in `.agh/skills/<name>/SKILL.md` with `name:` and `description:` in the front matter.
- **How to use:** open "Skills" in the agent card or in the Run popup and tick the skills for the task (up to 8). Skills whose description matches the task are marked "suggested"; nothing is applied automatically.
- **What the agent gets:** the text of each chosen skill, appended to the agent's instructions (API providers) and to the work order (CLI and IDE agents). Scripts or other files inside a skill folder are not run and not sent.
- **Safety:** a skill from the project repository must be opened and read before it can be ticked, because a cloned repo could contain hostile instructions. AGH stores a hash of each chosen skill and refuses to run if the file changed afterwards (tick it again to accept the new text). Secrets are masked, each skill is limited to 64 KB, symlinked folders are ignored, and skills cannot change the approved file scope or the approval rules. The Markdown export lists the skills a task used.
