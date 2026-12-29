@echo off
setlocal
cd /d "%~dp0"
title DARK RESET - DIAGNOSTICO CUENTA AISLADA
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp001_DIAGNOSTICAR_CUENTA_D1.ps1"
echo.
pause
endlocal
