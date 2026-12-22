@echo off
setlocal
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22 or newer for Windows, then run this launcher again.
  pause
  exit /b 1
)
node "%~dp0advisor.cjs"
if errorlevel 1 pause
