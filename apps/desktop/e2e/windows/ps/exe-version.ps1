# Prints the product version of an installed or built exe, or exits 1 when the
# file is missing or has no version resource.
param([Parameter(Mandatory = $true)][string]$Path)
if (-not (Test-Path -LiteralPath $Path)) { exit 1 }
$info = (Get-Item -LiteralPath $Path).VersionInfo
$version = if ($info.ProductVersion) { $info.ProductVersion.Trim() } else { $info.FileVersion.Trim() }
if (-not $version) { exit 1 }
$version
exit 0
