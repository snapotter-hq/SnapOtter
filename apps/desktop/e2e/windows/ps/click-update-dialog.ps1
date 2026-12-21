# Clicks a button on the updater's native Windows dialog (Tauri's dialog plugin
# uses a class #32770 window with standard Button children). Run in session 1
# through windows-fleet.sh interactive. Waits up to -TimeoutSec for the dialog
# because the updater logs the offer just before it opens.
param(
  [Parameter(Mandatory = $true)][string]$Title,
  [Parameter(Mandatory = $true)][string]$Button,
  [int]$TimeoutSec = 30
)
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class UpdateDialog {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  static string Text(IntPtr h) {
    var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString();
  }
  static string Class(IntPtr h) {
    var s = new StringBuilder(128); GetClassName(h, s, 128); return s.ToString();
  }
  public static bool Click(string title, string button) {
    bool done = false;
    EnumWindows((h, l) => {
      if (done || !IsWindowVisible(h)) return true;
      if (Text(h) != title) return true;
      if (Class(h) != "#32770") return true;
      EnumChildWindows(h, (ch, l2) => {
        if (done || !IsWindowVisible(ch)) return true;
        if (Class(ch) != "Button") return true;
        if (Text(ch).Replace("&", "") != button) return true;
        RECT r; GetWindowRect(ch, out r);
        int x = (r.Left + r.Right) / 2, y = (r.Top + r.Bottom) / 2;
        SendMessage(ch, 0x00F5, IntPtr.Zero, IntPtr.Zero);
        System.Threading.Thread.Sleep(100);
        if (IsWindow(h) && IsWindow(ch)) {
          SetForegroundWindow(h);
          SetCursorPos(x, y);
          System.Threading.Thread.Sleep(80);
          mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
          System.Threading.Thread.Sleep(40);
          mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
        }
        done = true;
        return true;
      }, IntPtr.Zero);
      return true;
    }, IntPtr.Zero);
    return done;
  }
  public static string Describe() {
    var found = new List<string>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var title = Text(h);
      var cls = Class(h);
      if (cls != "#32770") return true;
      var buttons = new List<string>();
      EnumChildWindows(h, (ch, l2) => {
        if (Class(ch) == "Button") buttons.Add(Text(ch));
        return true;
      }, IntPtr.Zero);
      found.Add("[" + title + "] buttons: " + String.Join(", ", buttons));
      return true;
    }, IntPtr.Zero);
    return found.Count == 0 ? "(none)" : String.Join("; ", found);
  }
}
"@
$deadline = (Get-Date).AddSeconds($TimeoutSec)
while ((Get-Date) -lt $deadline) {
  if ([UpdateDialog]::Click($Title, $Button)) {
    "clicked [$Button] on [$Title]"
    exit 0
  }
  Start-Sleep -Milliseconds 300
}
"dialog [$Title] with button [$Button] not found; dialogs: $([UpdateDialog]::Describe())"
exit 1
