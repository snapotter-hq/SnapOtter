# Builds the Windows NSIS installer on the windows fleet laptop (Plan 5).
#   build-windows.ps1 -Label <label> [-Fleet]
# -Fleet turns on Plan 3's fleet-test feature (test runtime source, Plan 5's
# Windows test hooks). A build without it is release-shaped but unsigned;
# real releases come only from Plan 6's workflow. At launch the fleet build's
# updater reads SNAPOTTER_TEST_UPDATE_ENDPOINT and SNAPOTTER_TEST_UPDATE_PUBKEY
# to test a local latest.json signed with a throwaway key.
param([Parameter(Mandatory = $true)][string]$Label, [switch]$Fleet)
# Continue, not Stop: under Stop, PowerShell 5.1 turns a native tool's stderr
# line into a terminating error. Exit codes are checked explicitly instead.
$ErrorActionPreference = "Continue"
$base = "C:\Users\user\snapotter-desktop"
$src = Join-Path $base "$Label\src"
$env:CARGO_TARGET_DIR = Join-Path $base "target"
# build.rs refuses fleet-test under a release build, and a release build
# needs real keys; neither belongs on the laptop.
Remove-Item Env:\SNAPOTTER_RELEASE_BUILD -ErrorAction SilentlyContinue
Set-Location (Join-Path $src "apps\desktop\src-tauri")

$want = "tauri-cli 2.12.4"
$have = (cargo tauri --version) | Out-String
if ($have.Trim() -notlike "$want*") { Write-Output "need $want (cargo install tauri-cli --version =2.12.4 --locked), found $have"; exit 1 }
if (-not (Test-Path "..\ui\dist\index.html")) { Write-Output "ui\dist is missing: build the UI on the Mac first (windows-fleet.sh build)"; exit 1 }
if (-not (Test-Path "..\wsl-launcher\dist\launcher-rootfs.tar")) { Write-Output "the launcher tar is missing (LAUNCHER_TAR or windows-fleet.sh build)"; exit 1 }
$stray = Get-ChildItem -Recurse -Force -Filter "._*" .. | Select-Object -First 1
if ($stray) { Write-Output "AppleDouble file $($stray.FullName) in the tree: ship with COPYFILE_DISABLE=1"; exit 1 }

# The UI is prebuilt on the Mac (the laptop has no Node), so skip Tauri's
# beforeBuildCommand. Bundles never serve the Vite dev server. Fleet builds may
# point the updater at a local http fixture; release-shaped builds keep Tauri's
# https-only default.
$override = Join-Path $base "$Label\no-before-build.json"
if ($Fleet) {
  $overrideJson = '{"build":{"beforeBuildCommand":"","devUrl":null},"plugins":{"updater":{"dangerousInsecureTransportProtocol":true}}}'
} else {
  $overrideJson = '{"build":{"beforeBuildCommand":"","devUrl":null}}'
}
Set-Content -Path $override -Value $overrideJson -Encoding ascii

# Panic locations in the shell and its registry dependencies otherwise embed
# C:\Users\user. CARGO_ENCODED_RUSTFLAGS keeps paths with spaces unambiguous.
# rustc checks remap prefixes last-to-first, so broad roots go first and the
# specific checkout prefix last, where it wins.
$remaps = @()
foreach ($prefix in @($env:CARGO_HOME, $env:USERPROFILE)) {
  if ($prefix) { $remaps += "--remap-path-prefix=$($prefix -replace '\\', '/')=/build/home" }
}
$remaps += "--remap-path-prefix=$($src -replace '\\', '/')=/build/src"
$env:CARGO_ENCODED_RUSTFLAGS = $remaps -join [char]31

$tauriArgs = @("tauri", "build", "--config", $override)
if ($Fleet) {
  $tauriArgs += @("--features", "fleet-test")
}
& cargo @tauriArgs
if ($LASTEXITCODE -ne 0) { Write-Output "cargo tauri build failed ($LASTEXITCODE)"; exit 1 }

$setup = Get-ChildItem (Join-Path $env:CARGO_TARGET_DIR "release\bundle\nsis") -Filter "*-setup.exe" |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $setup) { Write-Output "no NSIS installer under $env:CARGO_TARGET_DIR\release\bundle\nsis"; exit 1 }
$out = Join-Path $base $Label
# Release-shaped builds carry the public name; the fleet scripts keep finding
# -Fleet installers at SnapOtter-setup.exe.
$installerName = "SnapOtter-setup.exe"
if (-not $Fleet) {
  $version = (Get-Content (Join-Path $src "apps\desktop\src-tauri\tauri.conf.json") -Raw | ConvertFrom-Json).version
  $installerName = "SnapOtter-Setup-$version.exe"
}
$installer = Join-Path $out $installerName
Copy-Item $setup.FullName $installer -Force
Copy-Item (Join-Path $env:CARGO_TARGET_DIR "release\snapotter-desktop.exe") (Join-Path $out "snapotter-desktop.exe") -Force
"installer: $installer ($([math]::Round($setup.Length / 1MB, 1)) MB, $($setup.Length) bytes)"
"sha256: $((Get-FileHash $installer).Hash.ToLower())"
exit 0
