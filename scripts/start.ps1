$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
if (-not (Test-Path ".env")) { throw "Missing .env. Copy .env.example to .env first." }
npm run dev
