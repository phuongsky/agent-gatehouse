[CmdletBinding()]
param(
  [string]$InstallPath = "C:\Tools\HERO-Agent-Command-Center",
  [switch]$SkipNpmInstall
)
$ErrorActionPreference = "Stop"
Write-Host "HERO Agent Command Center installer" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 20.11+ is required. Install the current Node.js LTS and rerun."
}
$nodeVersion = (node -p "process.versions.node").Trim()
$major = [int]($nodeVersion.Split('.')[0])
if ($major -lt 20) { throw "Node.js 20.11+ required. Found $nodeVersion" }

$source = Split-Path -Parent $PSScriptRoot
if ((Resolve-Path $source).Path -ne (Resolve-Path $InstallPath -ErrorAction SilentlyContinue).Path) {
  New-Item -ItemType Directory -Force -Path $InstallPath | Out-Null
  Copy-Item -Path (Join-Path $source '*') -Destination $InstallPath -Recurse -Force -Exclude @('node_modules','data','.env')
}
Set-Location $InstallPath

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "Created .env. Edit HACC_ALLOWED_PROJECT_ROOTS before registering projects." -ForegroundColor Yellow
}
if (-not $SkipNpmInstall) {
  npm install
  if ($LASTEXITCODE -ne 0) { throw "npm install failed." }
}
Write-Host ""
Write-Host "Installed at $InstallPath" -ForegroundColor Green
Write-Host "Start with: npm run dev"
Write-Host "Dashboard: http://127.0.0.1:5173"
Write-Host "API:       http://127.0.0.1:4317/api/health"
