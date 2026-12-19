# Silent uninstall. Tauri's silent uninstall leaves "Delete the application
# data" unticked, so the data is kept.
$root = Join-Path $env:LOCALAPPDATA "SnapOtter"
$u = Join-Path $root "uninstall.exe"
$exe = Join-Path $root "snapotter-desktop.exe"
if (-not (Test-Path $u)) { "no uninstaller at $u"; exit 1 }
$p = Start-Process -FilePath $u -ArgumentList "/S" -Wait -PassThru
# The NSIS uninstaller copies itself to %TEMP% and returns at once, so wait
# for that copy (Un_A.exe or Au_.exe) and for the program to be gone.
$deadline = (Get-Date).AddSeconds(120)
while ((Get-Process -Name "Un_A", "Au_" -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
while ((Test-Path $exe) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
$gone = -not (Test-Path $exe)
"uninstall exit=$($p.ExitCode) exe_gone=$gone"
if ($p.ExitCode -ne 0 -or -not $gone) { exit 1 }
exit 0
