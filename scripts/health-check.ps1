$ErrorActionPreference = "Continue"
Write-Host "HACC health check" -ForegroundColor Cyan
foreach ($name in @("node","npm","git")) {
  $cmd = Get-Command $name -ErrorAction SilentlyContinue
  if ($cmd) { Write-Host "[PASS] $name $($cmd.Source)" -ForegroundColor Green }
  else { Write-Host "[FAIL] $name missing" -ForegroundColor Red }
}
try {
  $r = Invoke-RestMethod "http://127.0.0.1:4317/api/health" -TimeoutSec 3
  Write-Host "[PASS] API $($r.name) mode=$($r.mode)" -ForegroundColor Green
} catch { Write-Host "[WARN] API is not running" -ForegroundColor Yellow }
