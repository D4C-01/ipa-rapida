@echo off
setlocal
cd /d "%~dp0"
title DARK RESET - DIAGNOSTICO PUBLICO
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp006_DIAGNOSTICAR_URL_WORKER.ps1"
echo.
pause
endlocal
