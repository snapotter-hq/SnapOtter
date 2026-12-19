# Tauri's Windows signCommand for release builds: signs one file (the shell
# exe, the NSIS uninstaller, then the installer) with Azure Artifact Signing
# through signtool and the Artifact Signing dlib.
#   windows-sign.ps1 <file>
# The release workflow sets these after azure/login has signed in with OIDC
# (no client secret; the dlib uses the Azure CLI's token):
#   SIGNTOOL_EXE                 signtool.exe from Microsoft.Windows.SDK.BuildTools
#   ARTIFACT_SIGNING_DLIB        bin\x64\Azure.CodeSigning.Dlib.dll from Microsoft.ArtifactSigning.Client
#   ARTIFACT_SIGNING_METADATA    metadata.json naming the endpoint, account and certificate profile
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = "Stop"
foreach ($name in "SIGNTOOL_EXE", "ARTIFACT_SIGNING_DLIB", "ARTIFACT_SIGNING_METADATA") {
  $value = [Environment]::GetEnvironmentVariable($name)
  if (-not $value -or -not (Test-Path $value)) { Write-Output "windows-sign: $name is unset or missing"; exit 1 }
}
if (-not (Test-Path $File)) { Write-Output "windows-sign: no file at $File"; exit 1 }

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
