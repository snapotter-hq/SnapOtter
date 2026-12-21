# What the installer and app could have left behind, as one line of JSON.
#   leftovers.ps1 [-Root <dir>]   (default %LOCALAPPDATA%\SnapOtter)
# Read-only; runs in session 0. The fleet's own distros and tasks (Ubuntu,
# docker-desktop, SnapOtterWslRunnerKeepalive, ...) are reported as they are.
param([string]$Root = "")
$ErrorActionPreference = "Continue"
$env:WSL_UTF8 = "1"
$root = if ($Root) { $Root } else { Join-Path $env:LOCALAPPDATA "SnapOtter" }
$programs = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
[ordered]@{
  root = $root
  root_exists = Test-Path -LiteralPath $root
  root_children = @(Get-ChildItem -Force -LiteralPath $root -ErrorAction SilentlyContinue | ForEach-Object Name)
  exe = Test-Path -LiteralPath (Join-Path $root "snapotter-desktop.exe")
  uninstaller = Test-Path -LiteralPath (Join-Path $root "uninstall.exe")
  shortcut = [bool](Get-ChildItem -Path $programs -Recurse -Filter "SnapOtter*.lnk" -ErrorAction SilentlyContinue | Select-Object -First 1)
  uninstall_key = [bool](Test-Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SnapOtter")
  appdata = Test-Path (Join-Path $env:APPDATA "SnapOtter")
  webview_data = Test-Path (Join-Path $env:LOCALAPPDATA "com.snapotter.desktop")
  distros = @(& wsl.exe -l -q | ForEach-Object { "$_".Trim() } | Where-Object { $_ })
} | ConvertTo-Json -Compress -Depth 4
