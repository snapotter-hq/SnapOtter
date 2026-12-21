# Serves the updater e2e fixture over loopback for the laptop's app. Run in
# session 1 through windows-fleet.sh interactive --no-wait (session 0 kills
# child processes when ssh exits). -Root is the throwaway-key fixture tree;
# every request is appended to requests.log so the harness can prove which
# files the app fetched. Bound to 127.0.0.1 only.
param(
  [Parameter(Mandatory = $true, Position = 0)][int]$Port,
  [Parameter(Mandatory = $true, Position = 1)][string]$Root
)
$ErrorActionPreference = "Continue"
$rootFull = [IO.Path]::GetFullPath($Root)
$log = Join-Path $rootFull "requests.log"
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
$listener.Start()
Set-Content -Path (Join-Path $rootFull "server.pid") -Value $PID
while ($listener.IsListening) {
  try {
    $ctx = $listener.GetContext()
    $relative = $ctx.Request.Url.AbsolutePath.TrimStart("/")
    if (-not $relative) { $relative = "latest.json" }
    $file = [IO.Path]::GetFullPath((Join-Path $rootFull ($relative -replace "/", "\")))
    $inside = $file.StartsWith($rootFull + "\", [StringComparison]::OrdinalIgnoreCase)
    if ($inside -and (Test-Path -LiteralPath $file -PathType Leaf)) {
      $bytes = [IO.File]::ReadAllBytes($file)
      $ctx.Response.StatusCode = 200
      if ($file.EndsWith(".json", [StringComparison]::OrdinalIgnoreCase)) {
        $ctx.Response.ContentType = "application/json"
      } else {
        $ctx.Response.ContentType = "application/octet-stream"
      }
      $ctx.Response.ContentLength64 = $bytes.Length
      $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
      Add-Content -Path $log -Value ("{0} /{1} 200" -f $ctx.Request.HttpMethod, $relative)
    } else {
      $ctx.Response.StatusCode = 404
      Add-Content -Path $log -Value ("{0} /{1} 404" -f $ctx.Request.HttpMethod, $relative)
    }
    $ctx.Response.Close()
  } catch { }
}
