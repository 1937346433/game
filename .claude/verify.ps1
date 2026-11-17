# Headless verification runner for the game.
#   - boots the static server (or reuses one already listening)
#   - runs every assertion page in Edge headless and parses PASS/FAIL
#   - captures deterministic static frames and compares pixel hashes
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File .claude\verify.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File .claude\verify.ps1 -Update
#
# NOTE: keep this file pure ASCII. Windows PowerShell 5.1 reads .ps1 as ANSI
# unless it has a BOM, and non-ASCII text corrupts the parse.

[CmdletBinding()]
param(
  [int]$Port = 8137,
  [switch]$Update,          # rewrite the pixel baseline instead of comparing
  [switch]$SkipShots,       # assertions only
  [switch]$SelfCheck        # capture each scene twice and prove reproducibility
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

$here = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $here '..')).Path
$webRoot = (Resolve-Path (Join-Path $repo 'project\frontend')).Path
$baselineDir = Join-Path $repo 'doc\baseline'
$baselineJson = Join-Path $baselineDir 'baseline.json'

$edgeCandidates = @(
  'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
  'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
  'C:\Program Files\Google\Chrome\Application\chrome.exe',
  'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe'
)
$edge = $null
foreach ($c in $edgeCandidates) { if (Test-Path -LiteralPath $c) { $edge = $c; break } }
if (-not $edge) { throw 'no Chromium-based browser found (Edge/Chrome)' }

$profile = Join-Path $env:TEMP ('verify-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $profile -Force | Out-Null
$dumpFile = Join-Path $profile 'dom.html'
$errFile = Join-Path $profile 'edge.log'

function Test-Port {
  param([int]$p)
  return [bool](Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue)
}

function Invoke-Edge {
  param([string]$Url, [int]$Budget, [string]$Shot)
  if ($Shot) {
    $a = @('--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      "--user-data-dir=$profile", '--window-size=1280,720', '--force-device-scale-factor=1',
      "--virtual-time-budget=$Budget", "--screenshot=$Shot", '--dump-dom', $Url)
  } else {
    $a = @('--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      "--user-data-dir=$profile", '--window-size=1280,720', '--force-device-scale-factor=1',
      "--virtual-time-budget=$Budget", '--dump-dom', $Url)
  }
  $p = Start-Process -FilePath $edge -ArgumentList $a -PassThru -Wait `
    -RedirectStandardOutput $dumpFile -RedirectStandardError $errFile
  $html = if (Test-Path $dumpFile) { [IO.File]::ReadAllText($dumpFile) } else { '' }
  return @{ code = $p.ExitCode; html = $html }
}

function Get-PixelHash {
  param([string]$Path)
  Add-Type -AssemblyName System.Drawing -ErrorAction Stop
  $bmp = [System.Drawing.Bitmap]::FromFile($Path)
  try {
    $rect = New-Object System.Drawing.Rectangle 0, 0, $bmp.Width, $bmp.Height
    $data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly,
      [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
      $len = $data.Stride * $data.Height
      $buf = New-Object byte[] $len
      [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $buf, 0, $len)
    } finally {
      $bmp.UnlockBits($data)
    }
  } finally {
    $bmp.Dispose()
  }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $hash = $sha.ComputeHash($buf)
  $sha.Dispose()
  return [BitConverter]::ToString($hash).Replace('-', '')
}

# ---------------------------------------------------------------- server
$ownedServer = $false
if (-not (Test-Port $Port)) {
  Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $here 'serve.ps1'), '-Port', $Port
  ) | Out-Null
  $ownedServer = $true
  $ok = $false
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 250
    if (Test-Port $Port) { $ok = $true; break }
  }
  if (-not $ok) { throw "static server failed to start on port $Port" }
}

$baseUrl = "http://localhost:$Port"
$failures = New-Object System.Collections.ArrayList
$totalPass = 0
$totalFail = 0

try {
  Write-Output ''
  Write-Output '=== assertions ==='

  $pages = @('selftest', 'map', 'story', 'flow', 'perf')
  foreach ($pg in $pages) {
    $r = Invoke-Edge -Url "$baseUrl/test/$pg.html" -Budget 20000
    $title = [regex]::Match($r.html, '<title>(.*?)</title>').Groups[1].Value
    $pass = ([regex]::Matches($r.html, '>PASS<')).Count
    $fail = ([regex]::Matches($r.html, '>FAIL<')).Count
    $totalPass += $pass
    $totalFail += $fail

    $state = 'FAIL'
    if ($r.code -eq 0 -and $fail -eq 0 -and $title -match '^PASS \d+/\d+$') { $state = 'PASS' }
    Write-Output ("{0,-10} {1,-14} pass={2,-4} fail={3}" -f $pg, $state, $pass, $fail)

    # Keep a per-assertion record next to the pixel baseline. It is a review
    # artifact, not a gate: the gate is "all pass", this file says *which* ones.
    if ($pg -eq 'selftest') {
      $rows = [regex]::Matches($r.html, '<td class="(pass|fail)">(PASS|FAIL)</td><td>(.*?)</td><td[^>]*>(.*?)</td>')
      $lines = New-Object System.Collections.Generic.List[string]
      foreach ($m in $rows) {
        $lines.Add(('{0}  {1}  {2}' -f $m.Groups[2].Value, $m.Groups[3].Value, $m.Groups[4].Value))
      }
      $assertFile = Join-Path $repo 'doc\baseline\assertions.txt'
      $dir = Split-Path $assertFile -Parent
      if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
      Set-Content -Path $assertFile -Value $lines -Encoding UTF8
    }

    if ($state -ne 'PASS') {
      [void]$failures.Add("$pg.html -> title='$title' exit=$($r.code)")
      foreach ($m in [regex]::Matches($r.html, '<td class="fail">FAIL</td><td>(.*?)</td><td[^>]*>(.*?)</td>')) {
        Write-Output ('    FAIL: ' + $m.Groups[1].Value + ' | ' + $m.Groups[2].Value)
      }
    }
  }
  Write-Output ("assertions total: pass={0} fail={1}" -f $totalPass, $totalFail)

  # ---------------------------------------------------------------- pixels
  if (-not $SkipShots) {
    Write-Output ''
    Write-Output '=== static frames ==='

    # Marker names are percent-encoded on purpose: this script must stay pure
    # ASCII, and the map markers are CJK. Values are:
    #   %E4%B9%A6%E6%A1%8C = "desk", %E5%87%BA%E7%94%9F%E7%82%B9 = "spawn",
    #   %E7%9F%B3%E6%9F%B1 = "pillar"
    $scenes = @(
      @{ name = 'hall-desk';     url = '/test/shot.html?mode=map&map=ch1.hall&at=%E4%B9%A6%E6%A1%8C' },
      @{ name = 'hall-spawn';    url = '/test/shot.html?mode=map&map=ch1.hall&at=%E5%87%BA%E7%94%9F%E7%82%B9' },
      @{ name = 'cellar-pillar'; url = '/test/shot.html?mode=map&map=ch1.cellar&at=%E7%9F%B3%E6%9F%B1' }
    )

    if (-not (Test-Path $baselineDir)) { New-Item -ItemType Directory -Path $baselineDir -Force | Out-Null }

    $current = @{}
    foreach ($s in $scenes) {
      $png = Join-Path $baselineDir ($s.name + '.png')
      $r = Invoke-Edge -Url ($baseUrl + $s.url) -Budget 6000 -Shot $png
      $title = [regex]::Match($r.html, '<title>(.*?)</title>').Groups[1].Value
      if ($title -notmatch '^READY') {
        [void]$failures.Add("scene $($s.name) -> title='$title'")
        Write-Output ("{0,-16} FAIL  {1}" -f $s.name, $title)
        continue
      }
      # The page hashes the canvas at freeze time. That is the value we gate on:
      # a screenshot also depends on when the compositor happens to be sampled,
      # which is a property of the capture, not of the renderer.
      $frame = [regex]::Match($r.html, 'data-frame-hash="([^"]*)"').Groups[1].Value
      if (-not $frame -or $frame -like 'error:*') {
        [void]$failures.Add("scene $($s.name) has no frame hash (freeze failed)")
        Write-Output ("{0,-16} NO-HASH  {1}" -f $s.name, $frame)
        continue
      }
      $h = $frame

      if ($SelfCheck) {
        $png2 = Join-Path $profile ($s.name + '-2.png')
        $r2 = Invoke-Edge -Url ($baseUrl + $s.url) -Budget 6000 -Shot $png2
        $h2 = [regex]::Match($r2.html, 'data-frame-hash="([^"]*)"').Groups[1].Value
        if ($h -ne $h2) {
          [void]$failures.Add("scene $($s.name) is not reproducible")
          Write-Output ("{0,-16} NOT-REPRODUCIBLE  {1} vs {2}" -f $s.name, $h, $h2)
        }
      }

      $current[$s.name] = $h
    }

    if ($Update) {
      $current | ConvertTo-Json | Set-Content -Path $baselineJson -Encoding UTF8
      Write-Output ("baseline written: {0} scenes" -f $current.Count)
    } elseif (Test-Path $baselineJson) {
      $baseline = Get-Content -Raw $baselineJson | ConvertFrom-Json
      foreach ($k in $current.Keys) {
        $prop = $baseline.PSObject.Properties[$k]
        $want = if ($prop) { $prop.Value } else { $null }
        $got = $current[$k]
        if (-not $want) {
          [void]$failures.Add("scene $k has no baseline entry")
          Write-Output ("{0,-16} NO-BASELINE" -f $k)
        } elseif ($want -eq $got) {
          Write-Output ("{0,-16} PASS  {1}" -f $k, $got.Substring(0, 12))
        } else {
          [void]$failures.Add("scene $k pixel mismatch")
          Write-Output ("{0,-16} DIFF  {1} != {2}" -f $k, $got.Substring(0, 12), $want.Substring(0, 12))
        }
      }
    } else {
      [void]$failures.Add('no baseline file; run with -Update once')
      Write-Output 'no baseline yet - run: verify.ps1 -Update'
    }
  }

  # ---------------------------------------------------------------- summary
  Write-Output ''
  if ($failures.Count -eq 0) {
    Write-Output ("RESULT: OK  (assertions {0} passed)" -f $totalPass)
  } else {
    Write-Output ("RESULT: {0} PROBLEM(S)" -f $failures.Count)
    foreach ($f in $failures) { Write-Output ('  - ' + $f) }
  }
} finally {
  if ($ownedServer) {
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -like "*serve.ps1*" -and $_.CommandLine -like "*$Port*" } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }
  Remove-Item -LiteralPath $profile -Recurse -Force -ErrorAction SilentlyContinue
}

if ($failures.Count -gt 0) { exit 1 }
exit 0
