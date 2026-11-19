# One JSON line about WSL and Docker Desktop, so a run can tell whether the
# app's phases line up with changes in the laptop's other WSL users (Plan 5
# W17). Read-only: wsl.exe -l -v lists states without starting anything.
$env:WSL_UTF8 = "1"
$distros = [ordered]@{}
foreach ($line in @(wsl.exe -l -v | Select-Object -Skip 1)) {
  $f = @("$line".Replace("*", " ").Trim() -split "\s+" | Where-Object { $_ })
  if ($f.Count -ge 2) { $distros[$f[0]] = $f[1] }
}
$names = "vmmem", "vmmemWSL", "wslservice", "wslhost", "Docker Desktop", "com.docker.backend", "com.docker.build"
$procs = [ordered]@{}
foreach ($n in $names) {
  $p = @(Get-Process -Name $n -ErrorAction SilentlyContinue)
  $procs[$n] = $p.Count
  if ($n -like "vmmem*" -and $p.Count -gt 0) {
    $procs["${n}_started"] = ($p | Sort-Object StartTime | Select-Object -First 1).StartTime.ToUniversalTime().ToString("o")
  }
}
[ordered]@{
  now = (Get-Date).ToUniversalTime().ToString("o")
  distros = $distros
  processes = $procs
} | ConvertTo-Json -Compress -Depth 4
