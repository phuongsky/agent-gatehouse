import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";
import { git } from "../executor/git.js";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-disp-"));
const project = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-dproj-"));
const bin = fs.mkdtempSync(path.join(os.tmpdir(), "hacc-bin-"));
// Stand-in CLIs: read the whole prompt from stdin, log it to HACC_TEST_OUT (when set), then edit files.
// POSIX: #!/bin/sh script; Windows: .cmd shim (spawn with shell:true resolves it via PATHEXT).
const script = (name: string, body: string) =>
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nIN=$(cat)\nfirst=$(echo "$IN" | head -1)\necho "== ${"$"}{0##*/} ==" >> "${"$"}{HACC_TEST_OUT:-/dev/null}"\necho "$IN" >> "${"$"}{HACC_TEST_OUT:-/dev/null}"\n${body}\n`, { mode: 0o755 });
script("claude", `if [ -n "$HACC_SLOW" ]; then touch ../lock-$$; n=$(ls ../lock-* | wc -l); echo $n >> "$HACC_SLOW"; sleep 0.4; rm ../lock-$$; fi\nif [ -n "$HACC_SPLIT_OK" ]; then echo A >> a.txt; echo "claude split"; exit 0; fi\necho changed >> a.txt\necho sneaky > b.txt\necho "got: $first"`);
script("codex", `if [ -n "$HACC_SLOW" ]; then touch ../lock-$$; n=$(ls ../lock-* | wc -l); echo $n >> "$HACC_SLOW"; sleep 0.4; rm ../lock-$$; fi\nif [ -n "$HACC_SPLIT_OK" ]; then echo B > b.txt; echo "codex split"; exit 0; fi\necho codex-edit >> a.txt\necho "codex saw handoff"`);
// Windows: .cmd shims delegate to a PowerShell fake (always present; batch can't read all of stdin or count locks).
fs.writeFileSync(path.join(bin, "fake-cli.ps1"), `
param([string]$Name)
$inputText = [Console]::In.ReadToEnd()
$first = ($inputText -split "\`r?\`n")[0]
if ($env:HACC_TEST_OUT) { Add-Content -Path $env:HACC_TEST_OUT -Value ("== $Name ==" + "\`n" + $inputText) }
if ($Name -eq "claude") {
  if ($env:HACC_SLOW) {
    $lock = Join-Path ".." ("lock-" + $PID); New-Item -ItemType File -Path $lock -Force | Out-Null
    $n = (Get-ChildItem .. -Filter "lock-*").Count
    Add-Content -Path $env:HACC_SLOW -Value $n
    Start-Sleep -Milliseconds 400; Remove-Item $lock -Force
  }
  if ($env:HACC_SPLIT_OK) {
    Add-Content -Path "a.txt" -Value "A"
    Write-Output "claude split"
    exit
  }
  Add-Content -Path "a.txt" -Value "changed"
  Set-Content -Path "b.txt" -Value "sneaky"
  Write-Output "got: $first"
} else {
  if ($env:HACC_SLOW) {
    $lock = Join-Path ".." ("lock-" + $PID); New-Item -ItemType File -Path $lock -Force | Out-Null
    $n = (Get-ChildItem .. -Filter "lock-*").Count
    Add-Content -Path $env:HACC_SLOW -Value $n
    Start-Sleep -Milliseconds 400; Remove-Item $lock -Force
  }
  if ($env:HACC_SPLIT_OK) {
    Set-Content -Path "b.txt" -Value "B"
    Write-Output "codex split"
    exit
  }
  Add-Content -Path "a.txt" -Value "codex-edit"
  Write-Output "codex saw handoff"
}
`);
fs.writeFileSync(path.join(bin, "claude.cmd"), `@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0fake-cli.ps1" claude\r\n`);
fs.writeFileSync(path.join(bin, "codex.cmd"), `@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0fake-cli.ps1" codex\r\n`);
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
process.env.HACC_DATA_DIR = dataDir;
process.env.HACC_ALLOWED_PROJECT_ROOTS = project;
process.env.HACC_EXECUTOR = "apply";
process.env.HACC_ALLOW_CLI = "true";
process.env.HACC_REQUIRE_REVIEW = "true";
// config.ts snapshots env at import time, so this must be set before the dynamic imports below.
process.env.ANTHROPIC_API_KEY = "";
const { initDb, query, run } = await import("../db.js");
const { createTask, createApproval, decideApproval } = await import("../orchestrator.js");
const { createExecution, captureExecution } = await import("../executor/executions.js");
const { startDispatch, buildWorkOrder, listDispatches, fanOut } = await import("./dispatch.js");
const { reviewExecution, parseVerdict } = await import("./review.js");
const { providers } = await import("../providers/index.js");
const { startRevise, startSplit } = await import("./dispatch.js");
// A reviewer whose answers the test controls.
const answers: string[] = [];
providers.push({ id: "scripted", kind: "mock", available: () => true, run: async () => ({ text: answers.shift() ?? "VERDICT: APPROVE", provider: "scripted", model: "t" }) } as any);

async function prepared(files: string[]) {
  const taskId = createTask("Edit a", "change a.txt please");
  run("UPDATE tasks SET project_id='p1' WHERE id=?", [taskId]);
  const approval = createApproval(taskId, "edit", files);
  run("UPDATE approvals SET status='approved' WHERE id=?", [approval.id]);
  return createExecution(approval.id);
}
const rows = (id: string) => listDispatches(id) as any[];
const until = async (fn: () => boolean) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 50)); } throw new Error("timeout"); };
/** A pipeline is finished once its automatic capture row (done or failed) exists. */
const waitDone = async (id: string) => { await until(() => rows(id).some(r => r.target === "auto-capture")); return rows(id).find(r => r.mode === "cli"); };
const waitCliDone = async (id: string) => { await until(() => rows(id).length > 0 && rows(id).every(r => r.status !== "running" && r.status !== "queued") && !rows(id).some(r => r.mode === "cli" && r.status === "queued")); await new Promise(r => setTimeout(r, 100)); };

beforeAll(async () => {
  await git(project, ["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(project, "a.txt"), "one\n");
  await git(project, ["add", "-A"]);
  await git(project, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]);
  await initDb();
  run("INSERT INTO projects(id,name,root_path,created_at,updated_at) VALUES(?,?,?,?,?)", ["p1", "demo", project, new Date().toISOString(), new Date().toISOString()]);
});

describe("dispatch + cross-review", () => {
  it("work order lists the scope and rules", async () => {
    const x = await prepared(["a.txt"]);
    const md = buildWorkOrder(x.id);
    expect(md).toContain("- a.txt"); expect(md).toContain("change a.txt please"); expect(md).toMatch(/Work only inside this folder/);
  });

  it("runs a CLI agent in the worktree; out-of-scope edits are rejected at capture", async () => {
    const x = await prepared(["a.txt"]);
    const before = fs.readFileSync(path.join(project, "a.txt"), "utf8");
    const r = startDispatch(x.id, "claude-code");
    expect(r.mode).toBe("cli");
    expect(() => startDispatch(x.id, "claude-code")).toThrow(/already running/);
    const d = await waitDone(x.id);
    expect(d.status).toBe("done"); expect(d.output).toContain("got: # Work order");
    expect(fs.readFileSync(path.join(project, "a.txt"), "utf8")).toBe(before); // main tree untouched
    const auto = rows(x.id).find(r => r.target === "auto-capture");
    expect(auto.status).toBe("failed"); expect(auto.error).toMatch(/scope|outside|not approved|b\.txt/i);
    expect((query<any>("SELECT status FROM executions WHERE id=?", [x.id])[0]).status).toBe("prepared");
  }, 30000);

  it("manual target returns worktree + order and runs nothing; unknown target rejected", async () => {
    const x = await prepared(["a.txt"]);
    const r = startDispatch(x.id, "roo-code") as any;
    expect(r.mode).toBe("manual"); expect(r.worktreePath).toContain(x.id); expect(r.workOrder).toContain("Work order");
    expect(() => startDispatch(x.id, "rm -rf")).toThrow(/Unknown dispatch target/);
  }, 30000);

  it("cross-review is bound to the diff hash and gates approval when required", async () => {
    const x = await prepared(["a.txt", "b.txt"]);
    startDispatch(x.id, "claude-code"); await waitDone(x.id);
    const row = query<any>("SELECT * FROM executions WHERE id=?", [x.id])[0];
    expect(row.status).toBe("captured"); // captured automatically
    const cap = { diffApprovalId: row.diff_approval_id as string, diffHash: row.diff_hash as string };
    expect(() => decideApproval(cap.diffApprovalId, true, cap.diffHash)).toThrow(/cross-review/);
    const rev = await reviewExecution(x.id, "mock");
    expect(["approve", "changes", "block", "unclear"]).toContain(rev.verdict);
    expect(rev.warning).toBeUndefined(); // mock is not the same vendor as claude-code
    decideApproval(cap.diffApprovalId, true, cap.diffHash);
    expect(query("SELECT id FROM reviews WHERE diff_hash=?", [cap.diffHash]).length).toBe(1);
  }, 30000);

  it("unavailable reviewer is refused; verdict parsing", async () => {
    const x = await prepared(["a.txt", "b.txt"]);
    startDispatch(x.id, "claude-code"); await waitDone(x.id);
    // ANTHROPIC_API_KEY was cleared before config.ts imported, so anthropic is unavailable.
    await expect(reviewExecution(x.id, "anthropic")).rejects.toThrow(/not available/);
    expect(parseVerdict("VERDICT: CHANGES\n- x")).toBe("changes");
    expect(parseVerdict("looks fine")).toBe("unclear");
  }, 30000);

  it("auto-capture can be switched off, then capture is manual", async () => {
    const x = await prepared(["a.txt", "b.txt"]);
    startDispatch(x.id, "claude-code", { autoCapture: false });
    await waitCliDone(x.id);
    expect(rows(x.id).some(r => r.target === "auto-capture")).toBe(false);
    expect((query<any>("SELECT status FROM executions WHERE id=?", [x.id])[0]).status).toBe("prepared");
    await captureExecution(x.id);
  }, 30000);

  it("chain: the second agent gets the first one's report and the diff so far, in the same worktree", async () => {
    const out = path.join(dataDir, "chain-out.txt"); process.env.HACC_TEST_OUT = out;
    const x = await prepared(["a.txt", "b.txt"]);
    const r = startDispatch(x.id, "claude-code", { chain: ["codex"] }) as any;
    expect(r.steps).toEqual(["claude-code", "codex"]);
    await waitDone(x.id);
    const cli = rows(x.id).filter(r => r.mode === "cli");
    expect(cli.map(r => r.target).sort()).toEqual(["claude-code", "codex"]);
    const log = fs.readFileSync(out, "utf8");
    const codexPart = log.slice(log.indexOf("== codex =="));
    expect(codexPart).toContain("## Handoff"); expect(codexPart).toContain("got: # Work order"); expect(codexPart).toContain("+changed");
    const wt = query<any>("SELECT worktree_path FROM executions WHERE id=?", [x.id])[0].worktree_path;
    expect(fs.readFileSync(path.join(wt, "a.txt"), "utf8")).toContain("codex-edit");
    expect(() => startDispatch(x.id, "roo-code", { chain: ["codex"] })).toThrow(); // not prepared anymore (captured)
    delete process.env.HACC_TEST_OUT;
  }, 30000);

  it("a failing first step stops the chain and skips auto-capture", async () => {
    const bad = path.join(bin, process.platform === "win32" ? "claude.cmd" : "claude");
    const keep = fs.readFileSync(bad, "utf8");
    fs.writeFileSync(bad, process.platform === "win32" ? "@echo off\r\npowershell.exe -NoProfile -Command \"exit 3\"\r\n" : "#!/bin/sh\ncat >/dev/null\nexit 3\n", { mode: 0o755 });
    try {
      const x = await prepared(["a.txt"]);
      startDispatch(x.id, "claude-code", { chain: ["codex"] });
      await waitCliDone(x.id);
      expect(rows(x.id).map(r => r.target)).toEqual(["claude-code"]);
      expect(rows(x.id)[0].status).toBe("failed");
    } finally { fs.writeFileSync(bad, keep, { mode: 0o755 }); }
  }, 30000);

  it("auto-review runs after auto-capture when a reviewer is given", async () => {
    const x = await prepared(["a.txt", "b.txt"]);
    startDispatch(x.id, "claude-code", { reviewProvider: "mock" });
    await until(() => rows(x.id).some(r => r.target === "auto-review"));
    expect(rows(x.id).find(r => r.target === "auto-review").status).toBe("done");
    expect(query("SELECT id FROM reviews WHERE execution_id=?", [x.id]).length).toBe(1);
  }, 30000);

  it("at most HACC_MAX_PARALLEL agents run at once; the rest are queued", async () => {
    const log = path.join(dataDir, "overlap.txt"); process.env.HACC_SLOW = log;
    const a = await prepared(["a.txt", "b.txt"]), b = await prepared(["a.txt", "b.txt"]), c = await prepared(["a.txt", "b.txt"]);
    for (const x of [a, b, c]) startDispatch(x.id, "claude-code");
    await Promise.all([a, b, c].map(x => waitDone(x.id)));
    const seen = fs.readFileSync(log, "utf8").trim().split("\n").map(Number);
    expect(Math.max(...seen)).toBeLessThanOrEqual(2); // default HACC_MAX_PARALLEL=2
    delete process.env.HACC_SLOW;
  }, 30000);

  it("fan-out: one approved plan, one worktree per agent; only the first merge wins", async () => {
    const taskId = createTask("fan", "change a.txt"); run("UPDATE tasks SET project_id='p1' WHERE id=?", [taskId]);
    const approval = createApproval(taskId, "edit", ["a.txt", "b.txt"]); run("UPDATE approvals SET status='approved' WHERE id=?", [approval.id]);
    await expect(fanOut(approval.id, [], {})).rejects.toThrow(/1 to 4/);
    const f = await fanOut(approval.id, ["claude-code", "codex"], {});
    expect(f.executions.filter(e => e.error)).toEqual([]);
    const ids = f.executions.map(e => e.executionId as string);
    expect(ids.length).toBe(2); expect(new Set(ids.map(i => query<any>("SELECT worktree_path w FROM executions WHERE id=?", [i])[0].w)).size).toBe(2);
    await Promise.all(ids.map(waitDone));
    // The same approval cannot be reused outside the group.
    await expect(createExecution(approval.id)).rejects.toThrow(/already used/);
    const { applyExecution } = await import("../executor/executions.js");
    const done = ids.map(i => query<any>("SELECT * FROM executions WHERE id=?", [i])[0]);
    for (const d of done) { await reviewExecution(d.id, "mock"); decideApproval(d.diff_approval_id, true, d.diff_hash); }
    await applyExecution(done[0].id, done[0].diff_hash);
    await expect(applyExecution(done[1].id, done[1].diff_hash)).rejects.toThrow(/HEAD moved|not clean/);
  }, 30000);

  const exec = (id: string) => query<any>("SELECT * FROM executions WHERE id=?", [id])[0];
  const targetsOf = (id: string) => rows(id).slice().reverse().map(r => r.target);

  it("reviewer says CHANGES -> second agent fixes with the findings -> recapture -> review again", async () => {
    const out = path.join(dataDir, "revise-out.txt"); process.env.HACC_TEST_OUT = out;
    answers.push("VERDICT: CHANGES\n- a.txt: handle the empty case (FIXME-123)", "VERDICT: APPROVE\nlooks good");
    const x = await prepared(["a.txt", "b.txt"]);
    startDispatch(x.id, "claude-code", { reviewProvider: "scripted", fixWith: "codex" });
    await until(() => rows(x.id).filter(r => r.target === "auto-review" && r.status === "done").length === 2);
    expect(targetsOf(x.id)).toEqual(["claude-code", "auto-capture", "auto-review", "revise", "codex", "auto-capture", "auto-review"]);
    const log = fs.readFileSync(out, "utf8"); const codexPart = log.slice(log.indexOf("== codex =="));
    expect(codexPart).toContain("## Review feedback to address"); expect(codexPart).toContain("FIXME-123");
    const e = exec(x.id);
    expect(e.status).toBe("captured"); expect(e.diff_text).toContain("codex-edit");
    const approvals = query<any>("SELECT status FROM approvals WHERE kind='diff' AND task_id=?", [e.task_id]).map(a => a.status).sort();
    expect(approvals).toEqual(["pending", "superseded"]); // the first diff's approval was voided
    expect(listDispatches(x.id).every((r: any) => r.status !== "failed")).toBe(true);
    delete process.env.HACC_TEST_OUT;
  });

  it("stops after the maximum number of fix rounds and leaves the decision to a person", async () => {
    answers.push("VERDICT: BLOCK\nno", "VERDICT: BLOCK\nstill no");
    const x = await prepared(["a.txt", "b.txt"]);
    startDispatch(x.id, "claude-code", { reviewProvider: "scripted", fixWith: "codex", maxRounds: 1 });
    await until(() => rows(x.id).some(r => r.target === "revise" && r.status === "failed"));
    expect(rows(x.id).find(r => r.target === "revise" && r.status === "failed").error).toMatch(/maximum number of fix rounds/);
    expect(rows(x.id).filter(r => r.target === "codex").length).toBe(1);
    expect(exec(x.id).status).toBe("captured");
  });

  it("manual revise: needs a CHANGES/BLOCK review of the current diff", async () => {
    const x = await prepared(["a.txt", "b.txt"]);
    startDispatch(x.id, "claude-code"); await waitDone(x.id);
    expect(() => startRevise(x.id, "codex")).toThrow(/cross-review/);
    answers.push("VERDICT: APPROVE\nok"); await reviewExecution(x.id, "scripted");
    expect(() => startRevise(x.id, "codex")).toThrow(/nothing to fix/);
    answers.push("VERDICT: CHANGES\nplease"); await reviewExecution(x.id, "scripted");
    const before = exec(x.id).diff_hash;
    expect(() => startRevise(x.id, "roo-code")).toThrow(/headless CLI/);
    startRevise(x.id, "codex");
    await until(() => rows(x.id).filter(r => r.target === "auto-capture").length === 2);
    expect(exec(x.id).diff_hash).not.toBe(before); expect(exec(x.id).status).toBe("captured");
  });

  it("split: agents work at the same time on different files and the results are merged", async () => {
    const log = path.join(dataDir, "split-overlap.txt"); process.env.HACC_SLOW = log; process.env.HACC_SPLIT_OK = "1";
    try {
      const before = fs.readFileSync(path.join(project, "a.txt"), "utf8");
      const x = await prepared(["a.txt", "b.txt"]);
      const r = startSplit(x.id, [{ target: "claude-code", files: ["a.txt"] }, { target: "codex", files: ["b.txt"] }]) as any;
      expect(r.agents.length).toBe(2);
      await until(() => rows(x.id).some(r => r.target === "split-merge") || rows(x.id).some(r => r.target === "auto-capture"));
      if (rows(x.id).some(r => r.target === "split-merge" && r.status === "failed")) {
        const failed = rows(x.id).find(r => r.target === "split-merge" && r.status === "failed");
        throw new Error("split-merge failed: " + failed?.error);
      }
      await waitDone(x.id);
      expect(Math.max(...fs.readFileSync(log, "utf8").trim().split("\n").map(Number))).toBe(2); // both ran at once
      const merge = rows(x.id).find(r => r.target === "split-merge"); expect(merge.status).toBe("done");
      const e = exec(x.id); expect(e.status).toBe("captured");
      expect(e.diff_text).toContain("+A"); expect(e.diff_text).toContain("+B");
      expect(fs.readFileSync(path.join(project, "a.txt"), "utf8")).toBe(before); // main tree untouched
      const wts = await git(project, ["worktree", "list"]);
      expect(wts).not.toMatch(/-s0|-s1/); // scratch copies are gone
    } finally { delete process.env.HACC_SLOW; delete process.env.HACC_SPLIT_OK; }
  }, 30000);

  it("split: an agent touching a file that is not its own aborts the merge", async () => {
    const x = await prepared(["a.txt", "b.txt"]);
    startSplit(x.id, [{ target: "claude-code", files: ["a.txt"] }, { target: "codex", files: ["b.txt"] }]); // default fakes edit a.txt / b.txt both
    await until(() => rows(x.id).some(r => r.target === "split-merge"));
    expect(rows(x.id).find(r => r.target === "split-merge").status).toBe("failed");
    const wt = exec(x.id).worktree_path;
    expect((await git(wt, ["status", "--porcelain"])).trim()).toBe(""); // nothing was copied
    expect(exec(x.id).status).toBe("prepared");
  }, 30000);

  it("split: validates assignments", async () => {
    const x = await prepared(["a.txt", "b.txt"]);
    expect(() => startSplit(x.id, [{ target: "claude-code", files: ["a.txt"] }])).toThrow(/2 to 4/);
    expect(() => startSplit(x.id, [{ target: "claude-code", files: ["a.txt"] }, { target: "codex", files: ["a.txt"] }])).toThrow(/disjoint/);
    expect(() => startSplit(x.id, [{ target: "claude-code", files: ["a.txt"] }, { target: "codex", files: ["zzz.txt"] }])).toThrow(/approved scope/);
    expect(() => startSplit(x.id, [{ target: "claude-code", files: ["a.txt"] }, { target: "roo-code", files: ["b.txt"] }])).toThrow(/headless/);
  });
});
