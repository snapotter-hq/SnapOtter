# Pins the app version in a shipped tree's tauri.conf.json so windows-fleet.sh
# build --version can produce a signed-update fixture installer without
# editing the working tree.
param(
  [Parameter(Mandatory = $true)][string]$Conf,
  [Parameter(Mandatory = $true)][string]$Version
)
$ErrorActionPreference = "Stop"
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "bad app version: $Version" }
$text = [IO.File]::ReadAllText($Conf)
$re = New-Object System.Text.RegularExpressions.Regex ('"version"\s*:\s*"[^"]+"')
if (-not $re.IsMatch($text)) { throw "no version field in $Conf" }
$updated = $re.Replace($text, ('"version": "' + $Version + '"'), 1)
[IO.File]::WriteAllText($Conf, $updated)
"pinned $Conf to $Version"
exit 0
