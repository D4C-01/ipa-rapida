@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title DARK RESET - PUBLICAR CONTRASENAS PERSONALIZADAS
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp009_PUBLICAR_FIX_PBKDF2.ps1"
if errorlevel 1 echo ERROR: No se completo la publicacion.
echo.
pause
endlocal
