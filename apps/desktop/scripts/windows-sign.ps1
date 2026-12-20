# Tauri's Windows signCommand for release builds: signs one file (the shell
# exe, the NSIS uninstaller, then the installer) with Azure Artifact Signing
# through signtool and the Artifact Signing dlib.
#   windows-sign.ps1 <file>
# The release workflow sets these after azure/login has signed in with OIDC
# (no client secret; the dlib uses the Azure CLI's token):
#   SIGNTOOL_EXE                 signtool.exe from Microsoft.Windows.SDK.BuildTools
#   ARTIFACT_SIGNING_DLIB        bin\x64\Azure.CodeSigning.Dlib.dll from Microsoft.ArtifactSigning.Client
#   ARTIFACT_SIGNING_METADATA    metadata.json naming the endpoint, account and certificate profile
# Without those variables a local build skips signing and exits 0 with a log
# line; SNAPOTTER_RELEASE_BUILD=1 still fails instead of shipping unsigned.
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = "Stop"
if (-not (Test-Path -LiteralPath $File)) { Write-Output "windows-sign: no file at $File"; exit 1 }
$names = "SIGNTOOL_EXE", "ARTIFACT_SIGNING_DLIB", "ARTIFACT_SIGNING_METADATA"
$empty = @()
$invalid = @()
foreach ($name in $names) {
  $value = [Environment]::GetEnvironmentVariable($name)
  if (-not $value) {
    $empty += $name
  } elseif (-not (Test-Path -LiteralPath $value)) {
    $invalid += $name
  }
}
if ($invalid.Count -gt 0) {
  Write-Output "windows-sign: $($invalid -join ', ') points to a missing file"
  exit 1
}
if ($empty.Count -eq $names.Count) {
  # Local builds have no signing secrets: skip cleanly and say so. A release
  # build must never quietly produce an unsigned file, so it still fails.
  if ([Environment]::GetEnvironmentVariable("SNAPOTTER_RELEASE_BUILD") -eq "1") {
    Write-Output "windows-sign: $($empty -join ', ') unset or missing"
    exit 1
  }
  Write-Output "windows-sign: skipped unsigned build (signing tools are not configured)"
  exit 0
}
if ($empty.Count -gt 0) {
  # A typo in one variable must not turn signing into a silent skip.
  Write-Output "windows-sign: $($empty -join ', ') unset; all three signing variables are required"
  exit 1
}

# Artifact Signing certificates last three days, so the RFC 3161 timestamp is
# what keeps a signature valid afterwards.
& $env:SIGNTOOL_EXE sign /v /fd SHA256 /tr "http://timestamp.acs.microsoft.com" /td SHA256 `
  /d "SnapOtter" /du "https://snapotter.com" `
  /dlib $env:ARTIFACT_SIGNING_DLIB /dmdf $env:ARTIFACT_SIGNING_METADATA $File
if ($LASTEXITCODE -ne 0) { Write-Output "windows-sign: signtool failed ($LASTEXITCODE) on $File"; exit $LASTEXITCODE }
& $env:SIGNTOOL_EXE verify /pa /v $File | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Output "windows-sign: signtool verify failed on $File"; exit $LASTEXITCODE }
Write-Output "windows-sign: signed $File"
exit 0
