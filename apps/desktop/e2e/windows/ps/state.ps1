# Everything the harness asserts about the laptop, as one line of JSON.
# Plain ssh (session 0); nothing here changes the laptop.
#   state.ps1 [-Since ISO] [-Ports "a,b"] [-NeedleFile F] [-DistroLog N] [-Kept] [-Marker] [-NoWsl]
# -Since       list files in Downloads written after this time, with sha256
# -Ports       which of these ports listen, on Windows and inside WSL
# -NeedleFile  count processes whose command line holds this file's text
#              (the token goes in a file so it never sits on an argv here)
# -DistroLog   last N lines of the distro's own copy of the runtime log
# -Kept        sha256 of every output the runtime kept (/data/workspace/outputs)
# -Marker      whether the installed exe carries the fleet-test marker
# -NoWsl       skip every wsl.exe call (fast polling)
param(
  [string]$Since = "",
  [string]$Ports = "",
  [string]$NeedleFile = "",
  [int]$DistroLog = 0,
  [switch]$Kept,
  [switch]$Marker,
  [switch]$NoWsl
)
$ErrorActionPreference = "Continue"
$env:WSL_UTF8 = "1"
$Distro = "SnapOtter"
$root = Join-Path $env:LOCALAPPDATA "SnapOtter"
$exe = Join-Path $root "snapotter-desktop.exe"
$exeVersion = ""
if (Test-Path -LiteralPath $exe) {
  $vi = (Get-Item -LiteralPath $exe).VersionInfo
  if ($vi.ProductVersion) { $exeVersion = $vi.ProductVersion.Trim() }
  elseif ($vi.FileVersion) { $exeVersion = $vi.FileVersion.Trim() }
}

function In-Distro {
  # Arguments go through --exec, so no Linux shell re-splits them.
  & wsl.exe -d $Distro -u root --exec @args 2>$null | ForEach-Object { "$_".TrimEnd() }
}

$procs = @(Get-CimInstance Win32_Process)
$appPids = @($procs | Where-Object { $_.Name -eq "snapotter-desktop.exe" } | ForEach-Object { $_.ProcessId })
$bootProcs = @($procs | Where-Object { $_.Name -eq "wsl.exe" -and $_.CommandLine -like "*boot.sh*" } | ForEach-Object { $_.ProcessId })
# WebView2's processes for this app carry its data folder on the command line.
$webviewProcs = @($procs | Where-Object { $_.Name -eq "msedgewebview2.exe" -and $_.CommandLine -like "*com.snapotter.desktop*" } | ForEach-Object { $_.ProcessId })

$state = [ordered]@{
  now = (Get-Date).ToUniversalTime().ToString("o")
  app_running = $appPids.Count -gt 0
  app_pids = $appPids
  webview_processes = $webviewProcs.Count
  boot_wsl_processes = $bootProcs.Count
  root_exists = Test-Path $root
  exe = Test-Path $exe
  exe_version = $exeVersion
  uninstaller = Test-Path (Join-Path $root "uninstall.exe")
  uninstall_key = [bool](Test-Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SnapOtter")
  shortcut = [bool](Get-ChildItem -Path (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs") -Recurse -Filter "SnapOtter*.lnk" -ErrorAction SilentlyContinue | Select-Object -First 1)
  vhdx = Test-Path (Join-Path $root "wsl\ext4.vhdx")
  shell_json = Test-Path (Join-Path $root "shell.json")
  root_downloads = @(Get-ChildItem -File (Join-Path $root "downloads") -ErrorAction SilentlyContinue).Count
  webview_data = Test-Path (Join-Path $env:LOCALAPPDATA "com.snapotter.desktop")
  run_once = (Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce" -ErrorAction SilentlyContinue).SnapOtterSetup
  restart_marker = Test-Path (Join-Path $root "fleet-test-restart-requested")
}

if ($Since) {
  $t = [datetime]::Parse($Since, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind).ToUniversalTime()
  $state.downloads = @(Get-ChildItem -File (Join-Path $env:USERPROFILE "Downloads") -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTimeUtc -gt $t -and $_.Extension -notin ".crdownload", ".tmp", ".partial" } |
    ForEach-Object {
      $h = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName -ErrorAction SilentlyContinue).Hash
      [ordered]@{ name = $_.Name; bytes = $_.Length; sha256 = "$h".ToLower(); written = $_.LastWriteTimeUtc.ToString("o") }
    })
}

$portList = @($Ports -split "," | Where-Object { $_ -match "^[0-9]+$" })
if ($portList.Count -gt 0) {
  $state.listening_windows = @($portList | Where-Object { Get-NetTCPConnection -State Listen -LocalPort ([int]$_) -ErrorAction SilentlyContinue })
  # Who listens: WSL's localhost relay and the app are ours; anything else
  # (Docker Desktop publishing a container on 1349, say) was there on its own.
  $ours = "wslrelay", "wslhost", "snapotter-desktop"
  $state.listeners_windows = @(foreach ($port in $portList) {
    Get-NetTCPConnection -State Listen -LocalPort ([int]$port) -ErrorAction SilentlyContinue | ForEach-Object {
      $name = (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).Name
      [ordered]@{ port = $port; address = $_.LocalAddress; owner = $name; ours = $ours -contains $name }
    }
  })
}

if ($NeedleFile -and (Test-Path $NeedleFile)) {
  $needle = (Get-Content -Raw $NeedleFile).Trim()
  if ($needle) { $state.needle_in_argv = @($procs | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($needle) }).Count }
}

if ($Marker -and (Test-Path $exe)) {
  $text = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($exe))
  $state.fleet_marker = $text.Contains("snapotter-fleet-test-build")
}

if (-not $NoWsl) {
  $state.distros = @(wsl.exe -l -q | ForEach-Object { "$_".Trim() } | Where-Object { $_ })
  if ($state.distros -contains $Distro) {
    $state.launcher_status = @(In-Distro /opt/launcher/status.sh)
    $state.running = [bool]($state.launcher_status -contains "running=yes")
    if ($portList.Count -gt 0) { $state.busy_wsl = @(In-Distro /opt/launcher/ports-busy.sh @portList) }
    if ($DistroLog -gt 0) { $state.distro_log = @(In-Distro tail -n $DistroLog /var/lib/snapotter/runtime.log) }
    if ($Kept) {
      $state.kept = @(In-Distro sh -c 'cd /data/workspace/outputs 2>/dev/null && sha256sum -- */* 2>/dev/null' |
        Where-Object { $_ -match "^[0-9a-f]{64}  " } |
        ForEach-Object { [ordered]@{ sha256 = $_.Substring(0, 64); path = $_.Substring(66) } })
    }
  }
}

$state | ConvertTo-Json -Compress -Depth 5
