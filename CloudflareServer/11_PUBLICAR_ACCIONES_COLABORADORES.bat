@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title DARK RESET - PUBLICAR ACCIONES DE COLABORADORES
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp011_PUBLICAR_ACCIONES_COLABORADORES.ps1"
if errorlevel 1 echo ERROR: No se completo la publicacion.
echo.
pause
endlocal
