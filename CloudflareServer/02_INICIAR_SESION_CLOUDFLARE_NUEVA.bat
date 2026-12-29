@echo off
setlocal
cd /d "%~dp0"
title DARK RESET - SESION CLOUDFLARE AISLADA
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp002_INICIAR_SESION_CLOUDFLARE_NUEVA.ps1"
if errorlevel 1 echo No se pudo completar el inicio de sesion.
echo.
pause
endlocal
