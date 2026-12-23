import { spawn } from "node:child_process";

export type Picker = () => Promise<string | null>;

// The shell's BrowseForFolder dialog shows the full drive tree (This PC -> C:, D:, E:, ...)
// and is the standard "select folder" UX on Windows; the legacy .NET FolderBrowserDialog
// hides drives by default on Windows 10/11, which is why D:/E: were not visible.
const WIN_SCRIPT = [
  "Add-Type -AssemblyName System.Windows.Forms",
  "$shell = New-Object -ComObject Shell.Application",
  "$folder = $shell.BrowseForFolder(0, 'Choose the project folder for Agent Gatehouse', 0x40)",
  "if ($folder -ne $null) {",
  "  $path = $folder.Self.Path",
  "  if ($path -and (Test-Path -LiteralPath $path -PathType Container)) {",
  "    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
  "    [Console]::Out.Write($path)",
  "  }",
  "}"
].join(";");

function run(cmd: string, args: string[]): Promise<{ code: number | null; out: string; missing: boolean }> {
  return new Promise(resolve => {
    // Fixed argv, no shell, so nothing from the request reaches a command line.
    const child = spawn(cmd, args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (c: string) => { out += c; });
    const timer = setTimeout(() => child.kill(), 5 * 60_000);
    child.on("error", () => { clearTimeout(timer); resolve({ code: null, out: "", missing: true }); });
    child.on("close", code => { clearTimeout(timer); resolve({ code, out: out.replace(/[\r\n]+$/, ""), missing: false }); });
  });
}

/** Opens the operating system's folder dialog on this machine. Resolves null when the user cancels. */
export const nativePicker: Picker = async () => {
  if (process.platform === "win32") {
    const r = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", WIN_SCRIPT]);
    if (r.missing) throw new Error("PowerShell was not found; cannot open the folder dialog.");
    return r.out || null;
  }
  if (process.platform === "darwin") {
    const r = await run("osascript", ["-e", 'POSIX path of (choose folder with prompt "Choose the project folder for Agent Gatehouse")']);
    return r.code === 0 && r.out ? r.out.replace(/\/$/, "") || "/" : null;
  }
  for (const [cmd, args] of [
    ["zenity", ["--file-selection", "--directory", "--title=Choose the project folder for Agent Gatehouse"]],
    ["kdialog", ["--getexistingdirectory", process.env.HOME ?? "/"]]
  ] as Array<[string, string[]]>) {
    const r = await run(cmd, args);
    if (!r.missing) return r.code === 0 && r.out ? r.out : null;
  }
  throw new Error("No folder dialog available (install zenity or kdialog).");
};

let picker: Picker = nativePicker;
export const setPickerForTests = (p: Picker) => { picker = p; };
let busy = false;
export async function pickFolder(): Promise<string | null> {
  if (busy) throw new Error("A folder dialog is already open on your computer.");
  busy = true;
  try { return await picker(); } finally { busy = false; }
}
