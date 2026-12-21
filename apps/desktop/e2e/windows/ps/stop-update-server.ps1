# Stops the fixture server started by start-update-server.ps1. Best effort:
# the pid file is authoritative, with a command-line sweep for a stale pid.
param([Parameter(Mandatory = $true)][string]$Root)
$ErrorActionPreference = "Continue"
$stopped = @()
$pidFile = Join-Path $Root "server.pid"
if (Test-Path -LiteralPath $pidFile) {
  $id = 0
  if ([int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$id) -and $id -gt 0) {
    Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
    $stopped += $id
  }
}
Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -and $_.CommandLine -like "*serve-update.ps1*" -and $_.CommandLine -like "*$Root*"
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
  $stopped += $_.ProcessId
}
Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
"stopped $($stopped -join ',')"
exit 0
