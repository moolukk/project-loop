@echo off
setlocal
title Project Loop Terminal
cd /d "%~dp0runtime" || exit /b 1
set "PATH=%CD%;%PATH%"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NoExit
