[CmdletBinding()]
param(
  [switch]$ConfirmInstall
)
$ErrorActionPreference = "Stop"

$agy = Get-Command agy -ErrorAction SilentlyContinue
if (-not $agy) {
  throw "Antigravity CLI command 'agy' was not found. Install/enable the Antigravity CLI first."
}

Write-Host "This installs the separate Maestro Antigravity plugin." -ForegroundColor Cyan
Write-Host "It does not edit the existing global MCP config directly." -ForegroundColor Yellow
Write-Host "The plugin registers its own plugin-scoped MCP server and hooks."
Write-Host "Review upstream source before installing: https://github.com/josstei/maestro-orchestrate"

if (-not $ConfirmInstall) {
  $answer = Read-Host "Continue with agy plugin install? Type YES"
  if ($answer -cne "YES") {
    Write-Host "Cancelled. No changes made." -ForegroundColor Yellow
    exit 0
  }
}

agy plugin install https://github.com/josstei/maestro-orchestrate/tree/main/antigravity
if ($LASTEXITCODE -ne 0) { throw "Maestro plugin installation failed." }

Write-Host "Installed. Restart Antigravity, then run: agy plugin list" -ForegroundColor Green
Write-Host "Try /maestro:orchestrate in a supported Maestro runtime."
Write-Host "Note: verify subagent execution in your Antigravity IDE build; CLI/app support may differ."
