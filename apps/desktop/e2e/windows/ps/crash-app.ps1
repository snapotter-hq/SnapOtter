# A shell crash: kill the app outright. The Job Object then kills wsl.exe,
# boot.sh sees its stdin close and stops the runtime.
$p = @(Get-Process snapotter-desktop -ErrorAction SilentlyContinue)
if ($p.Count -eq 0) { "no app running"; exit 1 }
$p | Stop-Process -Force
"killed $($p.Count) process(es)"
exit 0
