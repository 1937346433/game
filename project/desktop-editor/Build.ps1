[CmdletBinding()]
param(
    [switch]$Test,
    [switch]$Run,
    [string]$Frontend = '',
    [string]$Project = ''
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$bin = Join-Path $root 'bin'
$exe = Join-Path $bin 'AbyssEngine.exe'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $compiler)) {
    throw 'The .NET Framework C# compiler was not found. Install .NET Framework 4.8 first.'
}
$runtime = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full' -ErrorAction SilentlyContinue
if (-not $runtime -or $runtime.Release -lt 528040) {
    throw 'This editor requires .NET Framework 4.8. It is not a self-contained .NET application.'
}
New-Item -ItemType Directory -Force -Path $bin | Out-Null
$sources = @(Get-ChildItem -LiteralPath (Join-Path $root 'src') -Filter '*.cs' -File | Sort-Object Name | Select-Object -ExpandProperty FullName)
$common = @('/nologo', '/codepage:65001', '/optimize+', '/warn:4', '/platform:anycpu',
    '/r:System.dll', '/r:System.Core.dll', '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll',
    '/r:System.Xml.dll', '/r:System.Web.Extensions.dll')
& $compiler @common '/target:winexe' '/main:AbyssCode.Program' "/win32manifest:$root\app.manifest" "/out:$exe" @sources
if ($LASTEXITCODE -ne 0) { throw "Editor compilation failed ($LASTEXITCODE)." }
Copy-Item -LiteralPath (Join-Path $root 'app.config') -Destination ($exe + '.config') -Force
Write-Output ("Built: " + $exe)
if ($Test) {
    $testExe = Join-Path $bin 'AbyssEngine.Tests.exe'
    $testSources = @(Get-ChildItem -LiteralPath (Join-Path $root 'tests') -Filter '*.cs' -File | Sort-Object Name | Select-Object -ExpandProperty FullName)
    & $compiler @common '/target:exe' '/main:AbyssCode.Tests.TestRunner' "/out:$testExe" @sources @testSources
    if ($LASTEXITCODE -ne 0) { throw "Test compilation failed ($LASTEXITCODE)." }
    Copy-Item -LiteralPath (Join-Path $root 'app.config') -Destination ($testExe + '.config') -Force
    & $testExe
    if ($LASTEXITCODE -ne 0) { throw "Engine editor tests failed ($LASTEXITCODE)." }
}
if ($Run) {
    if ([String]::IsNullOrWhiteSpace($Frontend)) { $Frontend = [IO.Path]::GetFullPath((Join-Path $root '..\frontend')) }
    if (-not (Test-Path -LiteralPath $Frontend -PathType Container)) { throw ("Frontend folder not found: " + $Frontend) }
    $arguments = @('--frontend', $Frontend)
    if (-not [String]::IsNullOrWhiteSpace($Project)) { $arguments += @('--project', $Project) }
    & $exe @arguments
}
