@echo off
setlocal
title Project Loop
cd /d "%~dp0runtime" || exit /b 1
".\node.exe" start.mjs
if errorlevel 1 (
  pause
  exit /b 1
)
