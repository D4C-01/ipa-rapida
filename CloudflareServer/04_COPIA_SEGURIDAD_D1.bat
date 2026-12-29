@echo off
setlocal
cd /d "%~dp0"
title DARK RESET - RESPALDO D1 AISLADO
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp004_COPIA_SEGURIDAD_D1.ps1"
echo.
pause
endlocal
