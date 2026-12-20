# Starts an installed app from a chosen path and waits for it, like
# launch-app.ps1 but for a custom install folder (/D=...). Run with
# run-interactive.ps1 -NoWait. Arguments: <snapotter-desktop.exe>.
$exe = $args[0]
if (-not (Test-Path -LiteralPath $exe)) { "not installed: $exe"; exit 1 }
$p = Start-Process -FilePath $exe -PassThru
Set-Content -Path (Join-Path $env:TEMP "snapotter-app.pid") -Value $p.Id
$p.WaitForExit()
Set-Content -Path (Join-Path $env:TEMP "snapotter-app-exit.txt") -Value $p.ExitCode
exit 0
