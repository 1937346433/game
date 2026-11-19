@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Build.ps1"
if errorlevel 1 (
  pause
  exit /b 1
)
"%~dp0bin\AbyssEngine.exe" --frontend "%~dp0..\frontend" %*
set "exitCode=%errorlevel%"
if not "%exitCode%"=="0" pause
endlocal & exit /b %exitCode%
