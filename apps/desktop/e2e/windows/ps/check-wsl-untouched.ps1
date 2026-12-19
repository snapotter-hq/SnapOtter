# Fails if any WSL distro other than SnapOtter (and SoPlan5*) differs from the
# baseline saved in Plan 5 W1 Step 5.
$env:WSL_UTF8 = "1"
$baseline = "C:\Users\user\plan5-wsl-baseline.txt"
if (-not (Test-Path $baseline)) { "FAIL no baseline at $baseline"; exit 1 }
$keep = { param($l) $l -notmatch "SnapOtter" -and $l -notmatch "SoPlan5" -and $l.Trim() -ne "" }
# STATE is volatile (Running or Stopped), so compare names, default marker and versions only.
$norm = { param($l) ($l -replace "\s+(Running|Stopped|Installing|Converting|Uninstalling)\s+", " ").Trim() }
$want = @(Get-Content $baseline | Where-Object { & $keep $_ } | ForEach-Object { & $norm $_ })
$have = @(wsl.exe -l -v | Where-Object { & $keep $_ } | ForEach-Object { & $norm $_ })
if ($have.Count -eq 0) { "FAIL wsl.exe -l -v printed nothing"; exit 1 }
$diff = Compare-Object $want $have
if ($diff) { "FAIL the laptop's own distros changed:"; $diff | Format-Table | Out-String; exit 1 }
"ok   the laptop's own distros are as before"
exit 0
