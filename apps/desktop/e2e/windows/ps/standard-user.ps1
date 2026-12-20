# Drives one temporary Standard local user through SnapOtter's per-user
# install and first run, for the Windows standard-user and username with
# spaces and non-ASCII tests. Run from session 1 as an elevated admin through
# windows-fleet.sh interactive --level Highest; the script starts each
# test-user step with Start-Process -Credential, which only works from an
# interactive desktop session.
#   standard-user.ps1 [-Action setup|install|launch|close|status|uninstall|reset|cleanup]
#                     [-Base <runtime base URL>] [-Version <runtime version>]
# The user name is "Snap T" + U+00EB + "st" (a space and a non-ASCII letter),
# built from a char code so this file stays ASCII for PowerShell 5.1.
param(
  [ValidateSet("setup", "install", "launch", "close", "status", "uninstall", "reset", "cleanup")]
  [string]$Action = "setup",
  [string]$Base = "http://127.0.0.1:18401/good",
  [string]$Version = "",
  [switch]$AsUser
)
$ErrorActionPreference = "Continue"
$name = "Snap T" + [char]0xEB + "st"
$password = "SnapT3st!Pass"
$userProfile = "C:\Users\$name"
$appRoot = Join-Path $userProfile "AppData\Local\SnapOtter"
$exe = Join-Path $appRoot "snapotter-desktop.exe"
$uninstaller = Join-Path $appRoot "uninstall.exe"
$publicScript = "C:\Users\Public\standard-user.ps1"
$setupPublic = "C:\Users\Public\snapotter-setup-su.exe"
# Per action: the launch wrapper writes its app_exit result when the app
# exits, which can land after the close action already wrote closed=yes.
$resultFile = Join-Path $userProfile "su-result-$Action.txt"
$runtimeVersion = if ($Version -ne "") {
  $Version
} elseif ($env:SU_TEST_RV) {
  $env:SU_TEST_RV
} else {
  "0.0.0-r1"
}

function Say-Result($text) {
  if (Test-Path -LiteralPath $userProfile) {
    Set-Content -Path $resultFile -Value $text -Encoding utf8
  }
  Write-Output $text
}

function Test-Shortcut {
  $programs = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
  [bool](Get-ChildItem -Path $programs -Recurse -Filter "SnapOtter*.lnk" -ErrorAction SilentlyContinue | Select-Object -First 1)
}

function Wait-ProcessExit($process, [int]$Seconds) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while (-not $process.HasExited -and (Get-Date) -lt $deadline) {
    [void]$process.WaitForExit(250)
  }
  return $process.HasExited
}

function Stop-TestUserProcesses {
  Get-Process -IncludeUserName -ErrorAction SilentlyContinue |
    Where-Object { $_.UserName -like "*\$name" } |
    ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
}

if ($AsUser) {
  switch ($Action) {
    "install" {
      if (-not (Test-Path -LiteralPath $setupPublic)) { Say-Result "installer_missing"; exit 1 }
      $p = Start-Process -FilePath $setupPublic -ArgumentList "/S" -Wait -PassThru
      # No WSL swap for the test user: the shared VM would keep a locked
      # swap.vhdx inside this temporary profile until the next reboot.
      Set-Content -Path (Join-Path $env:USERPROFILE ".wslconfig") -Value "[wsl2]`nswap=0`n" -Encoding ascii
      Say-Result "setup_exit=$($p.ExitCode) exe=$(Test-Path -LiteralPath $exe) uninstaller=$(Test-Path -LiteralPath $uninstaller) shortcut=$(Test-Shortcut)"
      exit $p.ExitCode
    }
    "launch" {
      $env:SNAPOTTER_TEST_RUNTIME_BASE = $Base
      $env:SNAPOTTER_TEST_RUNTIME_VERSION = $runtimeVersion
      $env:SNAPOTTER_TEST_PUBKEY = (Get-Content "C:\Users\Public\fixture-pubkey.txt" -Raw).Trim()
      $env:SNAPOTTER_TEST_WEBVIEW_DEBUG_PORT = "9222"
      $p = Start-Process -FilePath $exe -PassThru
      $p.WaitForExit()
      Say-Result "app_exit=$($p.ExitCode)"
      exit 0
    }
    "close" {
      $p = Get-Process snapotter-desktop -ErrorAction SilentlyContinue | Select-Object -First 1
      if (-not $p) { Say-Result "closed=no_app"; exit 0 }
      if (-not $p.CloseMainWindow()) { Say-Result "closed=no_window"; exit 1 }
      if (-not (Wait-ProcessExit $p 90)) { Say-Result "closed=timeout"; exit 1 }
      Say-Result "closed=yes"
      exit 0
    }
    "status" {
      $env:WSL_UTF8 = "1"
      $distros = (& wsl.exe -l -q 2>&1 | ForEach-Object { "$_".Trim() } | Where-Object { $_ }) -join ","
      $status = ""
      if ($distros -match "(^|,)SnapOtter(,|$)") {
        $status = (& wsl.exe -d SnapOtter -u root -- /opt/launcher/status.sh 2>&1 | ForEach-Object { "$_".Trim() }) -join ";"
      }
      $vhdx = Test-Path -LiteralPath (Join-Path $appRoot "wsl\ext4.vhdx")
      $pathOk = $env:USERPROFILE -eq ("C:\Users\Snap T" + [char]0xEB + "st")
      Say-Result "distros=$distros status=$status shell_json=$(Test-Path -LiteralPath (Join-Path $appRoot 'shell.json')) vhdx=$vhdx profile_path_ok=$pathOk"
      exit 0
    }
    "uninstall" {
      if (-not (Test-Path -LiteralPath $uninstaller)) { Say-Result "uninstaller_missing"; exit 1 }
      $p = Start-Process -FilePath $uninstaller -ArgumentList "/S" -Wait -PassThru
      $deadline = (Get-Date).AddSeconds(120)
      while ((Get-Process -Name "Un_A", "Au_" -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
      while ((Test-Path -LiteralPath $exe) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
      $env:WSL_UTF8 = "1"
      $distros = (& wsl.exe -l -q 2>&1 | ForEach-Object { "$_".Trim() } | Where-Object { $_ }) -join ","
      Say-Result "uninstall_exit=$($p.ExitCode) exe_gone=$(-not (Test-Path -LiteralPath $exe)) shortcut=$(Test-Shortcut) shell_json=$(Test-Path -LiteralPath (Join-Path $appRoot 'shell.json')) vhdx=$(Test-Path -LiteralPath (Join-Path $appRoot 'wsl\ext4.vhdx')) distros=$distros"
      exit 0
    }
    "reset" {
      & wsl.exe --terminate SnapOtter 2>&1 | Out-Null
      & wsl.exe --unregister SnapOtter 2>&1 | Out-Null
      Remove-Item -Force (Join-Path $appRoot "shell.json"), (Join-Path $appRoot "shell.lock"), (Join-Path $appRoot "wsl-setup.json") -ErrorAction SilentlyContinue
      Remove-Item -Recurse -Force (Join-Path $appRoot "downloads"), (Join-Path $appRoot "logs"), (Join-Path $appRoot "wsl") -ErrorAction SilentlyContinue
      New-Item -ItemType Directory -Force (Join-Path $appRoot "downloads") | Out-Null
      Say-Result "reset=yes"
      exit 0
    }
    default {
      Say-Result "unknown_asuser_action=$Action"
      exit 2
    }
  }
}

function Invoke-AsUser([string]$UserAction) {
  $pass = ConvertTo-SecureString $password -AsPlainText -Force
  $cred = New-Object System.Management.Automation.PSCredential(".\$name", $pass)
  Remove-Item -Force $resultFile -ErrorAction SilentlyContinue
  $a = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $publicScript, "-AsUser", "-Action", $UserAction, "-Base", $Base, "-Version", $runtimeVersion)
  $p = Start-Process -FilePath "powershell.exe" -Credential $cred -LoadUserProfile -ArgumentList $a -PassThru -WindowStyle Hidden
  return $p
}

switch ($Action) {
  "setup" {
    # Clear anything a failed earlier run left behind, including a locked
    # swap.vhdx. A profile that can't be removed fails setup with the path.
    Get-LocalUser -Name $name -ErrorAction SilentlyContinue | ForEach-Object { Remove-LocalUser -Name $_.Name }
    $profiles = @(Get-CimInstance Win32_UserProfile -ErrorAction SilentlyContinue | Where-Object { $_.LocalPath -eq $userProfile })
    foreach ($prof in $profiles) { Remove-CimInstance -InputObject $prof -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $userProfile) {
      Stop-TestUserProcesses
      & takeown.exe /F $userProfile /R /D Y 2>&1 | Out-Null
      & icacls.exe $userProfile /grant "administrators:F" /T /C 2>&1 | Out-Null
      $deadline = (Get-Date).AddSeconds(10)
      while ((Test-Path -LiteralPath $userProfile) -and (Get-Date) -lt $deadline) {
        Remove-Item -LiteralPath $userProfile -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $userProfile) { Start-Sleep -Milliseconds 250 }
      }
    }
    if (Test-Path -LiteralPath $userProfile) {
      Write-Output "stale_profile=$userProfile cannot be removed (reboot or unlock WSL swap.vhdx first)"
      exit 1
    }
    $pass = ConvertTo-SecureString $password -AsPlainText -Force
    New-LocalUser -Name $name -Password $pass -FullName "Snap Test" -Description "temporary SnapOtter Standard user test" -PasswordNeverExpires | Out-Null
    Add-LocalGroupMember -Group "Users" -Member $name
    $u = Get-LocalUser -Name $name
    Write-Output "created_len=$($u.Name.Length) enabled=$($u.Enabled)"
    Copy-Item -LiteralPath $PSCommandPath -Destination $publicScript -Force
  }
  "install" {
    $p = Invoke-AsUser "install"
    $p.WaitForExit()
    if (Test-Path -LiteralPath $resultFile) { Get-Content -LiteralPath $resultFile } else { "no_result" }
    exit $p.ExitCode
  }
  "launch" {
    # Wait for the wrapper, which waits for the app: keeps the scheduled task alive.
    $p = Invoke-AsUser "launch"
    $p.WaitForExit()
  }
  "close" {
    $p = Invoke-AsUser "close"
    $p.WaitForExit()
    if (Test-Path -LiteralPath $resultFile) { Get-Content -LiteralPath $resultFile } else { "no_result" }
    exit $p.ExitCode
  }
  "status" {
    $p = Invoke-AsUser "status"
    $p.WaitForExit()
    if (Test-Path -LiteralPath $resultFile) { Get-Content -LiteralPath $resultFile } else { "no_result" }
    exit $p.ExitCode
  }
  "uninstall" {
    $p = Invoke-AsUser "uninstall"
    $p.WaitForExit()
    if (Test-Path -LiteralPath $resultFile) { Get-Content -LiteralPath $resultFile } else { "no_result" }
    exit $p.ExitCode
  }
  "reset" {
    $p = Invoke-AsUser "reset"
    $p.WaitForExit()
    if (Test-Path -LiteralPath $resultFile) { Get-Content -LiteralPath $resultFile } else { "no_result" }
    exit $p.ExitCode
  }
  "cleanup" {
    $hadUser = [bool](Get-LocalUser -Name $name -ErrorAction SilentlyContinue)
    if ($hadUser) {
      $p = Invoke-AsUser "reset"
      $p.WaitForExit()
    }
    Stop-TestUserProcesses
    $deadline = (Get-Date).AddSeconds(10)
    while (@(Get-Process -IncludeUserName -ErrorAction SilentlyContinue | Where-Object { $_.UserName -like "*\$name" }).Count -gt 0 -and (Get-Date) -lt $deadline) {
      Stop-TestUserProcesses
      if (@(Get-Process -IncludeUserName -ErrorAction SilentlyContinue | Where-Object { $_.UserName -like "*\$name" }).Count -gt 0) { Start-Sleep -Milliseconds 250 }
    }
    Remove-LocalUser -Name $name -ErrorAction SilentlyContinue
    $profiles = @(Get-CimInstance Win32_UserProfile -ErrorAction SilentlyContinue | Where-Object { $_.LocalPath -eq $userProfile })
    foreach ($prof in $profiles) { Remove-CimInstance -InputObject $prof -ErrorAction SilentlyContinue }
    $deadline = (Get-Date).AddSeconds(20)
    while ((Test-Path -LiteralPath $userProfile) -and (Get-Date) -lt $deadline) {
      Stop-TestUserProcesses
      & takeown.exe /F $userProfile /R /D Y 2>&1 | Out-Null
      & icacls.exe $userProfile /grant "administrators:F" /T /C 2>&1 | Out-Null
      Remove-Item -LiteralPath $userProfile -Recurse -Force -ErrorAction SilentlyContinue
      if (Test-Path -LiteralPath $userProfile) { Start-Sleep -Milliseconds 250 }
    }
    Remove-Item -Force $publicScript, $setupPublic, "C:\Users\Public\fixture-pubkey.txt" -ErrorAction SilentlyContinue
    $publicLeft = @(Get-ChildItem "C:\Users\Public" -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "asuser*" -or $_.Name -like "standard-user*" -or $_.Name -like "su-*" -or $_.Name -like "snapotter-setup-su*" -or $_.Name -like "fixture-pubkey*" } | ForEach-Object Name)
    Write-Output "user_gone=$(-not [bool](Get-LocalUser -Name $name -ErrorAction SilentlyContinue)) profile_exists=$(Test-Path -LiteralPath $userProfile) public_left=$($publicLeft.Count)"
  }
  default {
    Write-Output "unknown_action=$Action"
    exit 2
  }
}
