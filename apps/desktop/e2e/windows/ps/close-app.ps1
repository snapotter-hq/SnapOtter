# Presses the window's close button the way a user does (WM_CLOSE through
# CloseMainWindow, which only reaches the window from session 1), then waits
# for the app to exit.
$p = Get-Process snapotter-desktop -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $p) { "no app running"; exit 0 }
$sw = [Diagnostics.Stopwatch]::StartNew()
if (-not $p.CloseMainWindow()) { "the app has no main window to close"; exit 1 }
if (-not $p.WaitForExit(90000)) { "app still running after 90 s"; exit 1 }
"app exited in $([math]::Round($sw.Elapsed.TotalSeconds, 1)) s"
exit 0
