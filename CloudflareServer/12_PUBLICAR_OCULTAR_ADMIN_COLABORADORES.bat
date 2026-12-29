@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title DARK RESET - PUBLICAR INTERFAZ COLABORADORES
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp012_PUBLICAR_OCULTAR_ADMIN_COLABORADORES.ps1"
if errorlevel 1 echo ERROR: No se completo la publicacion.
echo.
pause
endlocal
