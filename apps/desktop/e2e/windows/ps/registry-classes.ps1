# Snapshot HKCU\Software\Classes for the Windows acceptance registry checks.
# Captures every extension key with its full value/subkey tree, the names of
# all top-level class keys, and the merged effective default for each
# extension in -ExtensionsFile. Read-only; writes one JSON line.
#   registry-classes.ps1 [-ExtensionsFile <path>] [-OutFile <path>]
param(
  [string]$ExtensionsFile = "",
  [string]$OutFile = ""
)
$ErrorActionPreference = "Continue"

function Read-RegTree([string]$Path) {
  $item = Get-Item -LiteralPath $Path -ErrorAction SilentlyContinue
  if (-not $item) { return $null }
  $values = [ordered]@{}
  foreach ($name in @($item.GetValueNames() | Sort-Object)) {
    $raw = $item.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if ($raw -is [byte[]]) { $raw = [Convert]::ToBase64String($raw) }
    $kind = $item.GetValueKind($name).ToString()
    $values[$name] = [ordered]@{ kind = $kind; value = $raw }
  }
  $subkeys = [ordered]@{}
  foreach ($name in @($item.GetSubKeyNames() | Sort-Object)) {
    $subkeys[$name] = Read-RegTree (Join-Path $Path $name)
  }
  [ordered]@{ values = $values; subkeys = $subkeys }
}

$classes = @(Get-ChildItem -LiteralPath "HKCU:\Software\Classes" -ErrorAction SilentlyContinue)
$exts = [ordered]@{}
foreach ($key in @($classes | Where-Object { $_.PSChildName.StartsWith(".") } | Sort-Object PSChildName)) {
  $exts[$key.PSChildName] = Read-RegTree $key.PSPath
}
$names = @($classes | Select-Object -ExpandProperty PSChildName | Sort-Object)
$merged = [ordered]@{}
if ($ExtensionsFile -and (Test-Path -LiteralPath $ExtensionsFile)) {
  foreach ($line in @(Get-Content -LiteralPath $ExtensionsFile)) {
    $ext = "$line".Trim().TrimStart(".")
    if (-not $ext) { continue }
    $value = [Microsoft.Win32.Registry]::GetValue("HKEY_CLASSES_ROOT\.$ext", "", $null)
    if ($null -eq $value) { $merged[$ext] = $null } else { $merged[$ext] = "$value" }
  }
}
$snapshot = [ordered]@{
  exts = $exts
  classes = $names
  merged = $merged
  installer_assoc_key = Test-Path -LiteralPath "HKCU:\Software\SnapOtter\InstallerFileAssoc"
}
$json = $snapshot | ConvertTo-Json -Depth 8 -Compress
if ($OutFile) {
  Set-Content -LiteralPath $OutFile -Value $json -Encoding utf8
} else {
  [Console]::Out.WriteLine($json)
}
