# Starts the installed app and waits for it, so the scheduled task lives as
# long as the app does. Run with run-interactive.ps1 -NoWait. Extra arguments
# (for example --resume-setup) pass through to the app.
$exe = Join-Path $env:LOCALAPPDATA "SnapOtter\snapotter-desktop.exe"
if (-not (Test-Path $exe)) { "not installed: $exe"; exit 1 }
$p = if ($args.Count -gt 0) { Start-Process -FilePath $exe -ArgumentList $args -PassThru } else { Start-Process -FilePath $exe -PassThru }
Set-Content -Path (Join-Path $env:TEMP "snapotter-app.pid") -Value $p.Id
$p.WaitForExit()
Set-Content -Path (Join-Path $env:TEMP "snapotter-app-exit.txt") -Value $p.ExitCode
exit 0
