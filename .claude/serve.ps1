# Static read-only file server for the test pages.
# This project has no build chain (no node / python), so this is the whole toolchain.
# NOTE: keep this file pure ASCII -- Windows PowerShell 5.1 reads .ps1 as ANSI
# unless it has a BOM, and non-ASCII comments corrupt the parse.
param(
  [int]$Port = 8123,
  [string]$Root = ""
)

if ([string]::IsNullOrWhiteSpace($Root)) {
  $Root = Join-Path $PSScriptRoot "..\project\frontend"
}

$root = (Resolve-Path $Root).Path
$mime = @{
  ".html" = "text/html; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".png"  = "image/png"
  ".svg"  = "image/svg+xml"
  ".ttf"  = "font/ttf"
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try {
  $listener.Start()
} catch {
  Write-Output ("cannot listen on port " + $Port + ": " + $_.Exception.Message)
  exit 1
}
Write-Output ("serving " + $root + " at http://localhost:" + $Port + "/")

while ($listener.IsListening) {
  try {
    $ctx = $listener.GetContext()
    $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart("/")
    if ([string]::IsNullOrWhiteSpace($rel)) { $rel = "index.html" }

    $full = $null
    try { $full = (Resolve-Path (Join-Path $root $rel) -ErrorAction Stop).Path } catch { $full = $null }

    # read-only, and the resolved path must stay inside $root
    $ok = $false
    if ($full) {
      if ($full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
        if (Test-Path $full -PathType Leaf) { $ok = $true }
      }
    }

    if ($ok) {
      $bytes = [IO.File]::ReadAllBytes($full)
      $ext = [IO.Path]::GetExtension($full).ToLower()
      if ($mime.ContainsKey($ext)) { $ctx.Response.ContentType = $mime[$ext] }
      else { $ctx.Response.ContentType = "application/octet-stream" }
      $ctx.Response.ContentLength64 = $bytes.Length
      $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    } else {
      $ctx.Response.StatusCode = 404
      $msg = [Text.Encoding]::UTF8.GetBytes("404 " + $rel)
      $ctx.Response.OutputStream.Write($msg, 0, $msg.Length)
    }
    $ctx.Response.OutputStream.Close()
  } catch {
    # the browser dropping a connection early is normal, ignore it
  }
}
