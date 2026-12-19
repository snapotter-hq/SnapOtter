# Runs a script in the logged-on user's desktop session (session 1) from an
# ssh session (session 0, no desktop), through a one-off scheduled task.
#   run-interactive.ps1 -Script <path.ps1> [-Level Limited|Highest] [-TimeoutSec N] [-NoWait]
#   run-interactive.ps1 -Cleanup
# Environment lines (K=V) come from <script>.env and arguments from
# <script>.args, one per line, so nothing needs quoting through ssh.
# Limited is Medium integrity (what a user gets); Highest skips UAC prompts
# and is only for the prerequisite simulation (Plan 5 W18).
# -NoWait returns once the task is running (used to launch the app, which
# must outlive this call); the task is left registered and is removed by
# the next call with -Cleanup or by close-app.ps1.
param(
  [string]$Script,
  [ValidateSet("Limited", "Highest")][string]$Level = "Limited",
  [int]$TimeoutSec = 900,
  [switch]$NoWait,
  [switch]$Cleanup
)
$ErrorActionPreference = "Stop"
$prefix = "SnapOtterPlan5-"
if ($Cleanup) {
  Get-ScheduledTask -TaskName "$prefix*" -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false
  exit 0
}
if (-not $Script) { throw "-Script is required" }
$name = $prefix + [guid]::NewGuid().ToString("N").Substring(0, 8)
$dir = Join-Path $env:TEMP $name
New-Item -ItemType Directory -Force $dir | Out-Null
$log = Join-Path $dir "out.log"
$done = Join-Path $dir "done.txt"

$envLines = @()
if (Test-Path "$Script.env") { $envLines = @(Get-Content "$Script.env" | Where-Object { $_ -match "=" }) }
$argLines = @()
if (Test-Path "$Script.args") { $argLines = @(Get-Content "$Script.args" | Where-Object { $_ -ne "" }) }

$sb = New-Object System.Text.StringBuilder
[void]$sb.AppendLine('$ErrorActionPreference = "Continue"')
foreach ($line in $envLines) {
  $k, $v = $line -split "=", 2
  [void]$sb.AppendLine(('$env:{0} = ''{1}''' -f $k, ($v -replace "'", "''")))
}
$quotedArgs = ($argLines | ForEach-Object { "'" + ($_ -replace "'", "''") + "'" }) -join " "
[void]$sb.AppendLine(('try {{ & ''{0}'' {1} *>&1 | Out-File -Encoding utf8 ''{2}''; $code = $LASTEXITCODE }} catch {{ $_ | Out-File -Append -Encoding utf8 ''{2}''; $code = 99 }}' -f $Script, $quotedArgs, $log))
[void]$sb.AppendLine('if ($null -eq $code) { $code = 0 }')
[void]$sb.AppendLine(('Set-Content -Path ''{0}'' -Value $code' -f $done))
$wrapper = Join-Path $dir "wrapper.ps1"
Set-Content -Path $wrapper -Value $sb.ToString() -Encoding utf8

$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$wrapper`""
$principal = New-ScheduledTaskPrincipal -UserId (whoami) -LogonType Interactive -RunLevel $Level
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 4) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $name

if ($NoWait) {
  Start-Sleep -Seconds 2
  "started $name (log $log)"
  exit 0
}
$deadline = (Get-Date).AddSeconds($TimeoutSec)
while (-not (Test-Path $done)) {
  if ((Get-Date) -gt $deadline) {
    Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    if (Test-Path $log) { Get-Content $log }
    "TIMEOUT after $TimeoutSec s"
    exit 124
  }
  Start-Sleep -Milliseconds 500
}
Start-Sleep -Milliseconds 300
if (Test-Path $log) { Get-Content $log }
$code = [int](Get-Content $done)
Unregister-ScheduledTask -TaskName $name -Confirm:$false
Remove-Item -Recurse -Force $dir
exit $code
