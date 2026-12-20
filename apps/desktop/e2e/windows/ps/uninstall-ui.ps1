# The uninstaller's own UI, driven from session 1: answer the language
# dialog, set "Delete the application data" (ticked for "delete", unticked for
# "keep"), press Uninstall, then Close or Finish.
#   uninstall-ui.ps1 keep|delete [screenshot.png] [uninstaller.exe]
# Arguments are positional: run-interactive.ps1 passes each one quoted, so a
# -Switch would arrive as a plain string. The third argument is for a custom
# install folder (/D=...); the default is the per-user install root.
#
# NSIS's controls show up in UI Automation as bare panes with no Invoke or
# Toggle pattern (measured in the W16 dry run), so the controls are found and
# pressed with Win32 button messages: BM_GETCHECK and BM_SETCHECK for the
# box, and the WM_COMMAND BN_CLICKED a real click sends its dialog. Neither
# needs the window to be in the foreground.
param(
  [ValidateSet("keep", "delete")][string]$Data = "keep",
  [string]$Shot = "",
  [string]$Exe = ""
)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class NsisUi {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  public static string Text(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  public static string Class(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  public static List<IntPtr> TopWindows() {
    var r = new List<IntPtr>();
    EnumWindows((h, l) => { if (IsWindowVisible(h)) r.Add(h); return true; }, IntPtr.Zero);
    return r;
  }
  public static List<IntPtr> Children(IntPtr p) {
    var r = new List<IntPtr>();
    EnumChildWindows(p, (h, l) => { if (IsWindowVisible(h)) r.Add(h); return true; }, IntPtr.Zero);
    return r;
  }
  public static bool Checked(IntPtr h) { return SendMessage(h, 0x00F0, IntPtr.Zero, IntPtr.Zero).ToInt64() == 1; }
  public static void SetChecked(IntPtr h, bool on) { SendMessage(h, 0x00F1, (IntPtr)(on ? 1 : 0), IntPtr.Zero); Notify(h); }
  // WM_COMMAND with BN_CLICKED (0) in the high word, as a real click sends.
  public static void Notify(IntPtr h) { SendMessage(GetParent(h), 0x0111, (IntPtr)(GetDlgCtrlID(h) & 0xFFFF), h); }
}
"@

# Physical pixels, so the window capture isn't clipped on a scaled display.
[void][NsisUi]::SetProcessDPIAware()
function Find-Top($pattern, $seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  do {
    $w = [NsisUi]::TopWindows() | Where-Object { [NsisUi]::Text($_) -like $pattern } | Select-Object -First 1
    if ($w) { return $w }
    Start-Sleep -Milliseconds 300
  } while ((Get-Date) -lt $deadline)
  return $null
}
function Find-Button($win, $pattern) {
  [NsisUi]::Children($win) | Where-Object { [NsisUi]::Class($_) -eq "Button" -and ([NsisUi]::Text($_) -replace "&", "") -like $pattern } | Select-Object -First 1
}
function Show-Tree($win) {
  # What the window holds, so a renamed control is easy to match next time.
  [NsisUi]::Children($win) | ForEach-Object { "  $([NsisUi]::Class($_)) '$([NsisUi]::Text($_))' enabled=$([NsisUi]::IsWindowEnabled($_))" }
}
function Snap($path, $hwnd) {
  # The window itself (PrintWindow), so another app on top can't hide it.
  if (-not $path) { return }
  $r = New-Object NsisUi+RECT
  [void][NsisUi]::GetWindowRect($hwnd, [ref]$r)
  $bmp = New-Object System.Drawing.Bitmap ([math]::Max(1, $r.Right - $r.Left)), ([math]::Max(1, $r.Bottom - $r.Top))
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $dc = $g.GetHdc()
  [void][NsisUi]::PrintWindow($hwnd, $dc, 2)
  $g.ReleaseHdc($dc)
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

$u = if ($Exe) { $Exe } else { Join-Path $env:LOCALAPPDATA "SnapOtter\uninstall.exe" }
if (-not (Test-Path -LiteralPath $u)) { "no uninstaller at $u"; exit 1 }
Start-Process -FilePath $u | Out-Null
$TitlePattern = "SnapOtter*Uninstal*"
$LanguageDialogSeen = $false
# Tauri's un.onInit runs MUI_UNGETLANGUAGE. With the install language saved
# (hooks.nsh) it opens straight on the SnapOtter Uninstall page; a language
# dialog is a test failure, but dismiss it so the uninstall still completes.
$deadline = (Get-Date).AddSeconds(30)
$win = $null
while (-not $win -and (Get-Date) -lt $deadline) {
  $lang = Find-Top "Installer Language" 0
  if ($lang) {
    $LanguageDialogSeen = $true
    "FAIL: unexpected language dialog before the uninstaller"
    $ok = Find-Button $lang "OK"
    if ($ok) { [NsisUi]::Notify($ok) }
  }
  $win = Find-Top $TitlePattern 1
}
if (-not $win) { "uninstaller window not found; visible windows:"; [NsisUi]::TopWindows() | ForEach-Object { "  '$([NsisUi]::Text($_))'" }; exit 1 }
"window '$([NsisUi]::Text($win))'"
$box = Find-Button $win "*application data*"
if (-not $box) { "the delete-data checkbox is missing; the window holds:"; Show-Tree $win; exit 1 }
$want = $Data -eq "delete"
if ([NsisUi]::Checked($box) -ne $want) { [NsisUi]::SetChecked($box, $want) }
"checkbox=$([NsisUi]::Checked($box))"
if ([NsisUi]::Checked($box) -ne $want) { "the checkbox did not change"; exit 1 }
Snap $Shot $win
$go = Find-Button $win "Uninstall"
if (-not $go) { "no Uninstall button; the window holds:"; Show-Tree $win; exit 1 }
[NsisUi]::Notify($go)
$deadline = (Get-Date).AddSeconds(180)
while ((Get-Date) -lt $deadline) {
  $w = Find-Top $TitlePattern 2
  if (-not $w) { "uninstaller closed"; if ($LanguageDialogSeen) { exit 1 }; exit 0 }
  $end = Find-Button $w "Close"
  if (-not $end) { $end = Find-Button $w "Finish" }
  if ($end -and [NsisUi]::IsWindowEnabled($end)) {
    [NsisUi]::Notify($end)
    "finished"
    if ($LanguageDialogSeen) { exit 1 }
    exit 0
  }
  Start-Sleep -Milliseconds 500
}
"uninstaller did not finish; the window holds:"
$w = Find-Top $TitlePattern 1
if ($w) { Show-Tree $w }
exit 1
