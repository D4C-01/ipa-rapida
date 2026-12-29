@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title DARK RESET - DIAGNOSTICO Y REPARACION DE COLABORADORES
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp007_REPARAR_COLABORADORES.ps1"
if errorlevel 1 echo ERROR: La reparacion no ha finalizado.
echo.
pause
endlocal
