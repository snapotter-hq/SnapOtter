# Silent per-user install into a chosen folder (NSIS /D=...), for the install
# path with spaces test. Run in session 1 through run-interactive.ps1.
# Arguments: <setup.exe> <install folder>.
param(
  [Parameter(Mandatory = $true)][string]$Setup,
  [Parameter(Mandatory = $true)][string]$Dir
)
if (-not (Test-Path -LiteralPath $Setup)) { "no installer at $Setup"; exit 1 }
# One argument string: NSIS wants /D= last and unquoted, with spaces intact.
$p = Start-Process -FilePath $Setup -ArgumentList "/S /D=$Dir" -Wait -PassThru
"setup exit=$($p.ExitCode)"
$exe = Join-Path $Dir "snapotter-desktop.exe"
$uninstaller = Join-Path $Dir "uninstall.exe"
$programs = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
$lnk = Get-ChildItem -Path $programs -Recurse -Filter "SnapOtter*.lnk" -ErrorAction SilentlyContinue | Select-Object -First 1
$key = Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SnapOtter" -ErrorAction SilentlyContinue
"exe=$(Test-Path -LiteralPath $exe) uninstaller=$(Test-Path -LiteralPath $uninstaller) shortcut=$([bool]$lnk) uninstall_key=$($key -ne $null)"
"install_location=$($key.InstallLocation)"
if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $exe) -or -not (Test-Path -LiteralPath $uninstaller) -or -not $lnk) { exit 1 }
exit 0
