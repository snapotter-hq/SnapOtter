# Plan 5 W4: measure WSL's behavior with the real launcher, in throwaway
# distros. Usage (on windows, from the folder holding launcher-rootfs.tar and
# fake-runtime.tar):
#   powershell -NoProfile -ExecutionPolicy Bypass -File wsl-probe.ps1 [-Only P1,P2,...] [-RuntimeUrl URL -RuntimeVersion VER]
# Only ever imports, runs, terminates and unregisters SoPlan5Probe and
# SoPlan5Keep. The real-runtime probe (P10) downloads RuntimeUrl inside the
# probe distro; leave RuntimeUrl empty to skip it.
param(
  [string[]]$Only = @("P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10", "P11", "P12"),
  [string]$RuntimeUrl = "http://192.168.0.248:18400/0.0.0-r2/snapotter-runtime-0.0.0-r2-linux-amd64.tar.zst",
  [string]$RuntimeVersion = "0.0.0-r2"
)
$ErrorActionPreference = "Continue"
# powershell -File passes "-Only P1,P2" as one string.
$Only = @($Only | ForEach-Object { $_ -split "," })
$env:WSL_UTF8 = "1"
$Distro = "SoPlan5Probe"
$Keep = "SoPlan5Keep"
$FakeVer = "0.0.9-r1"
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Base = Join-Path $env:TEMP "so-plan5-probe"
$Wsl = Join-Path $env:SystemRoot "System32\wsl.exe"
$Token = -join ((1..32) | ForEach-Object { "{0:x2}" -f (Get-Random -Maximum 256) })

function Say($m) { Write-Output ("[{0:HH:mm:ss}] {1}" -f (Get-Date), $m) }
function Want($p) { $Only -contains $p }
# wsl.exe with an argument array. Arguments must not hold double quotes:
# Windows PowerShell 5.1 passes them to native programs unescaped.
function W { param([string[]]$A) $out = & $Wsl @A 2>&1 | Out-String; [pscustomobject]@{ Code = $LASTEXITCODE; Out = $out.Trim() } }
function Start-Wsl([string]$ArgLine) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $Wsl
  $psi.Arguments = $ArgLine
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.EnvironmentVariables["WSL_UTF8"] = "1"
  [System.Diagnostics.Process]::Start($psi)
}
# Raw bytes on the base stream: the StreamWriter can prepend a BOM, which
# would turn the first environment key into garbage for boot.sh.
function Send($p, [string]$text) {
  $b = [System.Text.Encoding]::ASCII.GetBytes(($text -replace "`r`n", "`n"))
  $p.StandardInput.BaseStream.Write($b, 0, $b.Length)
  $p.StandardInput.BaseStream.Flush()
}
# Run a sh script in a distro, fed on stdin, so no quoting crosses wsl.exe.
function Sh([string]$Name, [string]$Script, [int]$TimeoutS = 120) {
  $p = Start-Wsl "-d $Name -u root -- /bin/sh -s"
  $o = $p.StandardOutput.ReadToEndAsync()
  $e = $p.StandardError.ReadToEndAsync()
  Send $p $Script
  $p.StandardInput.Close()
  if (-not $p.WaitForExit($TimeoutS * 1000)) { $p.Kill() }
  $p.WaitForExit()
  [pscustomobject]@{ Code = $p.ExitCode; Out = ($o.Result + $e.Result).Trim() }
}
function State([string]$Name) {
  $m = [regex]::Match((W -A @("-l", "-v")).Out, "(?m)^\s*\*?\s*$Name\s+(\S+)")
  if ($m.Success) { $m.Groups[1].Value } else { "absent" }
}
function Ready([int]$Port) {
  try {
    [string](Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$Port/api/v1/readyz").StatusCode
  } catch {
    if ($_.Exception.Response) { [string][int]$_.Exception.Response.StatusCode } else { "down" }
  }
}
function Wait-Ready([int]$Port, [int]$Seconds) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $Seconds) {
    if ((Ready $Port) -eq "200") { return ("200 after {0:N1} s" -f $sw.Elapsed.TotalSeconds) }
    Start-Sleep -Milliseconds 500
  }
  "never within $Seconds s"
}
# Watch without attaching a new session (that would reset WSL's idle timer):
# readyz from Windows and the distro's state, printing each change.
function Watch([string]$Name, [int]$Port, [int]$Seconds) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $last = ""
  while ($sw.Elapsed.TotalSeconds -lt $Seconds) {
    $now = "state=$(State $Name) readyz=$(Ready $Port)"
    if ($now -ne $last) { Say ("  +{0:N1} s {1}" -f $sw.Elapsed.TotalSeconds, $now); $last = $now }
    Start-Sleep -Milliseconds 500
  }
}
function Unregister([string]$Name) {
  if ((State $Name) -ne "absent") { $r = W -A @("--unregister", $Name); Say "unregister $Name exit=$($r.Code)" }
}

$Inspect = @'
. /opt/launcher/lib.sh
printf 'status: %s\n' "$(/opt/launcher/status.sh | tr '\n' ' ')"
if [ -e "$STATE/boot.lock" ]; then
  if flock -n "$STATE/boot.lock" true; then echo boot_lock=free; else echo boot_lock=held; fi
else
  echo boot_lock=absent
fi
printf 'boot.sh pids: %s\n' "$(pgrep -f 'boot[a-z-]*[.]sh [0-9]' | tr '\n' ' ')"
printf 'stopped.txt: %s\n' "$(cat /data/fake/stopped.txt 2>/dev/null)"
ps -o pid,ppid,stat,comm | grep -v -E ' (ps|grep|sh -s)$'
'@

function EnvLines([int]$Port) {
  "SNAPOTTER_DESKTOP=1`nAUTH_ENABLED=false`nPORT=$Port`nHOST=127.0.0.1`nSNAPOTTER_DESKTOP_TOKEN=$Token`n" +
  "EMBEDDED_PG_PORT=15499`nEMBEDDED_REDIS_PORT=16499`nEMBEDDED_DB_PASSWORDS=1`nNODE_ENV=production`n" +
  "WORKSPACE_PATH=/data/workspace`nSNAPOTTER_TELEMETRY=0`nSNAPOTTER_RUNTIME_BACKEND=wsl2`n`n"
}
function Boot([string]$Ver, [int]$Port, [string]$Script = "/opt/launcher/boot.sh") {
  $p = Start-Wsl "-d $Distro -u root -- $Script $Ver"
  $script:BootOut = $p.StandardOutput.ReadToEndAsync()
  $script:BootErr = $p.StandardError.ReadToEndAsync()
  Send $p (EnvLines $Port)
  $p
}
# A crashed shell, as the Job Object does it: TerminateProcess on wsl.exe.
# Then watch from outside, then look inside, then try a second boot.
function KillAndObserve($p, [string]$Ver, [int]$Port, [int]$WatchS) {
  $p.Kill()
  $p.WaitForExit()
  if ($WatchS -gt 0) {
    Say "wsl.exe killed (exit=$($p.ExitCode)); watching without attaching for $WatchS s"
    Watch $Distro $Port $WatchS
  } else {
    # Another session attached (the next launch's status check, say) keeps
    # the distro up, so this shows what the launcher itself does.
    Say "wsl.exe killed (exit=$($p.ExitCode)); looking inside once a second for 12 s"
    foreach ($i in 1..12) {
      $r = Sh $Distro ". /opt/launcher/lib.sh; printf 'boot.sh=%s ' `"`$(pgrep -f 'boot[a-z-]*[.]sh [0-9]' | tr '\n' ',')`"; /opt/launcher/status.sh | grep running=; cat /data/fake/stopped.txt 2>/dev/null"
      Say ("  +{0} s {1} readyz={2}" -f $i, ($r.Out -replace "`r?`n", " "), (Ready $Port))
      Start-Sleep -Milliseconds 500
    }
  }
  Say "inside after the kill:"
  (Sh $Distro $Inspect).Out
  $r = Sh $Distro "printf '\n' | /opt/launcher/boot.sh $Ver >/dev/null 2>&1; echo second_boot_rc=`$?"
  Say "a new boot while the old one may linger: $($r.Out)"
}
# What the next launch does (W11 cleanup_stale): stop.sh, then terminate.
function Recover([string]$Ver) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $r = Sh $Distro "/opt/launcher/stop.sh 15; echo stop_rc=`$?; sleep 2" 60
  Say ("recovery stop.sh: {0} in {1:N1} s" -f ($r.Out -replace "`r?`n", " "), $sw.Elapsed.TotalSeconds)
  (Sh $Distro $Inspect).Out
}

if (Want "P1") {
  Unregister $Distro
  Unregister $Keep
  Remove-Item -Recurse -Force $Base -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force $Base | Out-Null
  Say "P1 import the launcher"
  $t = Measure-Command { $r = W -A @("--import", $Distro, "$Base\vhd", "$Here\launcher-rootfs.tar", "--version", "2") }
  Say ("import exit={0} seconds={1:N1} {2}" -f $r.Code, $t.TotalSeconds, $r.Out)
  $t = Measure-Command { $r = Sh $Distro "true" }
  Say ("first command in the new distro: exit={0} seconds={1:N1} {2}" -f $r.Code, $t.TotalSeconds, $r.Out)
}

if (Want "P2") {
  Say "P2 what wsl.conf gives us (no systemd, no automount, no interop)"
  (Sh $Distro @'
echo pid1=$(cat /proc/1/comm) id=$(id -u)
echo mnt=$(ls -A /mnt 2>/dev/null | tr '\n' ' ')
# The WSLInterop binfmt entry stays registered even with interop off, so
# try a real Windows program (the driver store holds some).
x=$(find /usr/lib/wsl/drivers -maxdepth 3 -iname '*.exe' 2>/dev/null | head -1)
if [ -z "$x" ]; then echo interop=untested; elif timeout 20 "$x" >/dev/null 2>&1; then echo interop=on; else echo interop=off; fi
echo session_env=$(env | cut -d= -f1 | sort | tr '\n' ' ')
echo LANG=${LANG-unset}
echo PATH=$PATH
grep -E ' (/run|/tmp|/sys/fs/cgroup|/usr/lib/wsl|/usr/lib/wsl/lib|/usr/lib/wsl/drivers|/dev/shm) ' /proc/mounts
echo cgroup_controllers=$(cat /sys/fs/cgroup/cgroup.controllers 2>&1)
echo wsl_lib=$(ls /usr/lib/wsl/lib 2>&1 | tr '\n' ' ')
ls -l /dev/dxg 2>&1
echo nameservers=$(grep -c nameserver /etc/resolv.conf)
echo hostname=$(hostname)
head -1 /proc/meminfo
echo self_cgroup=$(cat /proc/self/cgroup)
echo nproc=$(nproc) kernel=$(uname -r)
df -h / /run 2>/dev/null | tail -n +2
'@).Out
  $r = Sh $Distro "mkdir -p /run/so-probe && echo kept >/run/so-probe/x"
  Say ("/run kept across sessions of a running distro: " + (Sh $Distro "cat /run/so-probe/x 2>&1").Out)
}

if (Want "P3") {
  Say "P3 sparse right after a terminate, then retries every 10 s for 3 minutes"
  $r = W -A @("--terminate", $Distro); Say "terminate exit=$($r.Code)"
  $start = Get-Date
  foreach ($i in 1..18) {
    $r = W -A @("--manage", $Distro, "--set-sparse", "true")
    $sym = ([regex]::Match($r.Out, "Wsl/[A-Za-z0-9_/]+")).Value
    Say ("sparse try {0} after {1:N0} s: exit={2} {3}" -f $i, ((Get-Date) - $start).TotalSeconds, $r.Code, $sym)
    if ($r.Code -eq 0) { Say ("  " + $r.Out); break }
    Start-Sleep -Seconds 10
  }
}

if (Want "P4") {
  Say "P4 sparse while another distro (SoPlan5Keep, not Ubuntu) keeps the WSL VM up"
  $r = W -A @("--import", $Keep, "$Base\keep", "$Here\launcher-rootfs.tar", "--version", "2"); Say "import $Keep exit=$($r.Code)"
  W -A @("--manage", $Distro, "--set-sparse", "false") | Out-Null
  $keepP = Start-Wsl "-d $Keep -u root -- sleep 300"
  Start-Sleep -Seconds 5
  Sh $Distro "true" | Out-Null
  W -A @("--terminate", $Distro) | Out-Null
  $start = Get-Date
  $ok = $false
  foreach ($i in 1..18) {
    $r = W -A @("--manage", $Distro, "--set-sparse", "true")
    $sym = ([regex]::Match($r.Out, "Wsl/[A-Za-z0-9_/]+")).Value
    Say ("busy-VM sparse try {0} after {1:N0} s: exit={2} {3} keep={4}" -f $i, ((Get-Date) - $start).TotalSeconds, $r.Code, $sym, (State $Keep))
    if ($r.Code -eq 0) { $ok = $true; break }
    Start-Sleep -Seconds 10
  }
  Say "busy-VM sparse succeeded: $ok"
  $keepP.Kill()
  W -A @("--terminate", $Keep) | Out-Null
  Unregister $Keep
}

if (Want "P5") {
  Say "P5 install the fake runtime by streaming through wsl.exe stdin, and time 1 GiB of plain stdin"
  $p = Start-Wsl "-d $Distro -u root -- /opt/launcher/extract.sh $FakeVer"
  $o = $p.StandardOutput.ReadToEndAsync(); $e = $p.StandardError.ReadToEndAsync()
  $fs = [System.IO.File]::OpenRead("$Here\fake-runtime.tar"); $fs.CopyTo($p.StandardInput.BaseStream); $fs.Close(); $p.StandardInput.Close()
  $p.WaitForExit(); Say ("extract exit={0} {1} {2}" -f $p.ExitCode, $o.Result.Trim(), $e.Result.Trim())
  $p = Start-Wsl "-d $Distro -u root -- /bin/sh -c 'cat >/dev/null'"
  $buf = New-Object byte[] (1MB)
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  foreach ($i in 1..1024) { $p.StandardInput.BaseStream.Write($buf, 0, $buf.Length) }
  $p.StandardInput.Close(); $p.WaitForExit(); $sw.Stop()
  Say ("1 GiB through wsl.exe stdin: {0:N1} s, {1:N0} MB/s, exit={2}" -f $sw.Elapsed.TotalSeconds, (1073.741824 / $sw.Elapsed.TotalSeconds), $p.ExitCode)
}

if (Want "P6") {
  Say "P6 boot the fake runtime on 127.0.0.1, reach it from Windows, stop it by closing stdin"
  $p = Boot $FakeVer 18441
  Say ("readyz from Windows through localhost forwarding: " + (Wait-Ready 18441 30))
  $lan = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -like "192.168.0.*" } | Select-Object -First 1).IPAddress
  $lanCode = "none"; try { $lanCode = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "http://${lan}:18441/api/v1/readyz").StatusCode } catch { $lanCode = "refused" }
  Say "readyz on the LAN address $lan : $lanCode"
  Say ("inside: " + (((Sh $Distro $Inspect).Out -split "`r?`n" | Select-Object -First 3) -join " | "))
  Say ("fake env and mounts: " + ((Sh $Distro 'grep -E "^(PORT|HOST|LD_LIBRARY_PATH)=" /data/fake/env.txt; grep -E " /sys/fs/cgroup | /usr/lib/wsl | /tmp | /run " /data/fake/mountinfo.txt | cut -d" " -f5,9').Out -replace "`r?`n", " | "))
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $p.StandardInput.Close()
  $exited = $p.WaitForExit(30000)
  Say ("after closing stdin: wsl.exe exited={0} code={1} after {2:N1} s" -f $exited, $(if ($exited) { $p.ExitCode } else { "-" }), $sw.Elapsed.TotalSeconds)
  if (-not $exited) { $p.Kill() }
  Say ("boot.sh stderr: " + ($script:BootErr.Result.Trim() -replace "`r?`n", " | "))
  (Sh $Distro $Inspect).Out
}

if (Want "P7") {
  Say "P7 boot the fake runtime, then TerminateProcess wsl.exe (a crashed shell)"
  $p = Boot $FakeVer 18441
  Say ("readyz: " + (Wait-Ready 18441 30))
  KillAndObserve $p $FakeVer 18441 0
  Recover $FakeVer
  Say "P7b the same kill with nothing attached afterwards"
  $p = Boot $FakeVer 18441
  Say ("readyz: " + (Wait-Ready 18441 30))
  KillAndObserve $p $FakeVer 18441 45
  Recover $FakeVer
  if (Test-Path "$Here\boot-pipefix.sh") {
    Say "P7c the attached kill again, with boot.sh ignoring SIGPIPE after it starts the runtime (boot-pipefix.sh)"
    $fix = [System.IO.File]::ReadAllText("$Here\boot-pipefix.sh")
    $null = Sh $Distro ("cat >/root/boot-pipefix.sh <<'EOF'`n" + $fix + "EOF`nchmod 755 /root/boot-pipefix.sh`n")
    $p = Boot $FakeVer 18441 "/root/boot-pipefix.sh"
    Say ("readyz: " + (Wait-Ready 18441 30))
    KillAndObserve $p $FakeVer 18441 0
    Recover $FakeVer
  }
  Say ("readyz before the fresh boot (old runtime must be gone): " + (Ready 18441))
  $p = Boot $FakeVer 18441
  Say ("readyz: " + (Wait-Ready 18441 30))
  $p.StandardInput.Close(); [void]$p.WaitForExit(30000)
  Say "fresh boot stopped by closing stdin: exit=$($p.ExitCode)"
}

if (Want "P8") {
  Say "P8 what the Linux side sees when the wsl.exe client dies or closes stdin"
  $null = Sh $Distro @'
cat >/root/sigprobe.sh <<'EOF'
#!/bin/sh
# sigprobe.sh TAG WRITE: log signals, stdin EOF, reparenting and stdout errors.
LOG=/root/sig-$1.log
t() { cut -d' ' -f1 /proc/uptime; }
ppid() { awk '{ print $4 }' /proc/$$/stat; }
: >"$LOG"
P0=$(ppid)
echo "start $(t) pid=$$ ppid=$P0 parent=$(cat /proc/$P0/comm) sid=$(awk '{ print $6 }' /proc/$$/stat) tty_nr=$(awk '{ print $7 }' /proc/$$/stat) fd0=$(readlink /proc/$$/fd/0) fd1=$(readlink /proc/$$/fd/1)" >>"$LOG"
for s in HUP INT QUIT TERM PIPE USR1 ALRM; do trap "echo sig_$s \$(t) >>$LOG" "$s"; done
exec 3<&0
(exec 2>/dev/null; cat >/dev/null <&3; echo "stdin_eof $(t)" >>"$LOG") &
exec 3<&-
i=0
while [ "$i" -lt 120 ]; do
  if [ "$2" = yes ]; then printf 'hb %s\n' "$i" 2>/dev/null || echo "stdout_write_failed $(t)" >>"$LOG"; fi
  P=$(ppid)
  if [ "$P" != "$P0" ]; then echo "reparented $(t) to $P ($(cat /proc/$P/comm 2>/dev/null))" >>"$LOG"; P0=$P; fi
  sleep 0.5
  i=$((i + 1))
done
echo "end $(t)" >>"$LOG"
EOF
chmod 755 /root/sigprobe.sh
'@
  foreach ($case in @("kill-quiet", "kill-writing", "close-stdin")) {
    $write = if ($case -eq "kill-writing") { "yes" } else { "no" }
    $p = Start-Wsl "-d $Distro -u root -- /root/sigprobe.sh $case $write"
    $null = $p.StandardOutput.ReadToEndAsync(); $null = $p.StandardError.ReadToEndAsync()
    Start-Sleep -Seconds 3
    if ($case -eq "close-stdin") { $p.StandardInput.Close(); $exited = $p.WaitForExit(5000); Say "close-stdin: wsl.exe exited within 5 s: $exited" } else { $p.Kill(); $p.WaitForExit() }
    Start-Sleep -Seconds 6
    $r = Sh $Distro "cat /root/sig-$case.log; echo alive=`$(pgrep -f 'sigprobe.sh $case' | tr '\n' ' ')"
    Say "${case}:"
    $r.Out
    Sh $Distro "pkill -f 'sigprobe.sh $case'" | Out-Null
    if ($case -eq "close-stdin" -and -not $exited) { $p.Kill() }
  }
}

if (Want "P9") {
  Say "P9 the distro's idle stop: a bare sleep with no wsl.exe client attached"
  W -A @("--terminate", $Distro) | Out-Null
  $p = Start-Wsl "-d $Distro -u root -- /bin/sh -c 'sleep 600 </dev/null >/dev/null 2>&1 & echo started'"
  $p.WaitForExit()
  Say "detached sleep started, client exited ($($p.ExitCode)); watching the state for 60 s"
  Watch $Distro 1 60
}

if ((Want "P10") -and $RuntimeUrl) {
  Say "P10 the real runtime ${RuntimeVersion}: install inside the distro, boot, kill wsl.exe, recover, clean stop"
  W -A @("--terminate", $Distro) | Out-Null
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  # Probe only: the shell decodes zstd itself and streams a plain tar in (P5
  # measures that pipe), so zstd is added to this throwaway distro just here.
  $r = Sh $Distro @"
set -e
/opt/launcher/status.sh | grep -q 'installed=.*$RuntimeVersion' && { echo already installed; exit 0; }
apk add --no-cache zstd >/dev/null
rm -f /root/rt.fifo; mkfifo /root/rt.fifo
sha256sum </root/rt.fifo >/root/rt.sha &
wget -q -O - $RuntimeUrl | tee /root/rt.fifo | zstd -dc --long=31 | /opt/launcher/extract.sh $RuntimeVersion
wait
cut -d' ' -f1 /root/rt.sha
"@ 3600
  Say ("real install exit={0} in {1:N0} s: {2}" -f $r.Code, $sw.Elapsed.TotalSeconds, ($r.Out -replace "`r?`n", " | "))
  if ($r.Code -eq 0) {
    $pg = "unshare -m sh -c 'mount --bind /data /runtimes/$RuntimeVersion/data && chroot /runtimes/$RuntimeVersion sh -c ""ls -d /usr/lib/postgresql/*/bin | head -1 | xargs -I{} {}/pg_controldata /data/postgres""' 2>&1 | grep -E 'cluster state'; ls /data/postgres/postmaster.pid 2>/dev/null || echo no_postmaster_pid"
    $cases = @(
      @{ Name = "stock boot.sh, kill, a session attached"; Script = "/opt/launcher/boot.sh"; Watch = 0 },
      @{ Name = "stock boot.sh, kill, nothing attached"; Script = "/opt/launcher/boot.sh"; Watch = 45 },
      @{ Name = "boot-pipefix.sh, kill, a session attached"; Script = "/root/boot-pipefix.sh"; Watch = 0 },
      @{ Name = "boot-pipefix.sh, kill, nothing attached"; Script = "/root/boot-pipefix.sh"; Watch = 45 }
    )
    foreach ($c in $cases) {
      if (-not (Sh $Distro "test -x $($c.Script) && echo yes").Out) { Say "skip $($c.Name): no $($c.Script)"; continue }
      Say "P10 case: $($c.Name)"
      $p = Boot $RuntimeVersion 18442 $c.Script
      Say ("real readyz: " + (Wait-Ready 18442 300))
      if ($p.HasExited) {
        Say ("boot exited early ({0}): {1}" -f $p.ExitCode, ((($script:BootOut.Result + $script:BootErr.Result) -split "`r?`n" | Select-Object -Last 15) -join " | "))
        continue
      }
      # embedded-lib.sh's ready marker, so the stop isn't read as a failed first boot.
      Start-Sleep -Seconds 5
      KillAndObserve $p $RuntimeVersion 18442 $c.Watch
      Say ("Postgres before recovery: " + ((Sh $Distro $pg).Out -replace "`r?`n", " | "))
      Recover $RuntimeVersion
      Say ("Postgres after recovery: " + ((Sh $Distro $pg).Out -replace "`r?`n", " | "))
    }
    $p = Boot $RuntimeVersion 18442
    Say ("real readyz after recovery: " + (Wait-Ready 18442 300))
    Start-Sleep -Seconds 5
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $p.StandardInput.Close()
    $exited = $p.WaitForExit(60000)
    Say ("real stop by closing stdin: exited={0} code={1} in {2:N1} s" -f $exited, $(if ($exited) { $p.ExitCode } else { "-" }), $sw.Elapsed.TotalSeconds)
    if (-not $exited) { $p.Kill() }
    $log = $script:BootOut.Result + $script:BootErr.Result
    Say ("clean Postgres shutdown in the log: " + [bool]($log -match "database system is shut down"))
    Say ("token in the log: " + [bool]($log -match $Token))
    Say ("boot.sh lines: " + (($log -split "`r?`n" | Where-Object { $_ -match "^boot:" }) -join " | "))
    Say ("Postgres after the clean stop: " + ((Sh $Distro $pg).Out -replace "`r?`n", " | "))
    (Sh $Distro $Inspect).Out
  }
}

if (Want "P11") {
  Say "P11 list output bytes with WSL_UTF8"
  $raw = & $Wsl -l -q | Out-String
  Say ("first bytes of wsl -l -q: " + (([System.Text.Encoding]::UTF8.GetBytes($raw) | Select-Object -First 12) -join ","))
}

if (Want "P12") {
  Say "P12 clean up the probe distros only"
  W -A @("--terminate", $Distro) | Out-Null
  Unregister $Distro
  Unregister $Keep
  Remove-Item -Recurse -Force $Base -ErrorAction SilentlyContinue
  (W -A @("-l", "-v")).Out
}
