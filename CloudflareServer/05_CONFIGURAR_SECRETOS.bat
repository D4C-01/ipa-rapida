@echo off
setlocal
cd /d "%~dp0"
title DARK RESET - CONFIGURAR SECRETOS
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp005_CONFIGURAR_SECRETOS.ps1"
echo.
pause
endlocal
