@echo off
setlocal
cd /d "%~dp0runtime" || exit /b 1
".\node.exe" start.mjs --github
if errorlevel 1 (
  pause
  exit /b 1
)
