# Silent per-user install (installMode currentUser, so no UAC). Run in
# session 1 through run-interactive.ps1, like a user double-clicking it.
param([Parameter(Mandatory = $true)][string]$Setup)
if (-not (Test-Path $Setup)) { "no installer at $Setup"; exit 1 }
$p = Start-Process -FilePath $Setup -ArgumentList "/S" -Wait -PassThru
"setup exit=$($p.ExitCode)"
$root = Join-Path $env:LOCALAPPDATA "SnapOtter"
$exe = Join-Path $root "snapotter-desktop.exe"
$uninstaller = Join-Path $root "uninstall.exe"
$programs = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
$lnk = Get-ChildItem -Path $programs -Recurse -Filter "SnapOtter*.lnk" -ErrorAction SilentlyContinue | Select-Object -First 1
"exe=$(Test-Path $exe) uninstaller=$(Test-Path $uninstaller) shortcut=$([bool]$lnk)"
if ($p.ExitCode -ne 0 -or -not (Test-Path $exe) -or -not (Test-Path $uninstaller) -or -not $lnk) { exit 1 }
exit 0
