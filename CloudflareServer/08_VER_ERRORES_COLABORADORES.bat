@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title DARK RESET - LOGS EN VIVO COLABORADORES
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp008_VER_ERRORES_COLABORADORES.ps1"
echo.
pause
endlocal
