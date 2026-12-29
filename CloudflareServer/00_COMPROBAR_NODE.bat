@echo off
setlocal
cd /d "%~dp0"
title DARK RESET - Comprobar Windows

echo ==========================================
echo    DARK RESET - COMPROBAR WINDOWS
echo ==========================================
echo.
where node.exe >nul 2>&1
if errorlevel 1 goto NO_NODE
where npm.cmd >nul 2>&1
if errorlevel 1 goto NO_NODE

echo Node.js encontrado:
node --version
echo.
echo NPM encontrado:
call npm --version
if errorlevel 1 goto NO_NODE

echo.
echo CORRECTO: puedes ejecutar 03_ACTUALIZAR_SERVIDOR.bat
goto FIN

:NO_NODE
echo.
echo ERROR: No encuentro Node.js y npm en Windows.
echo 1. Instala la version LTS desde https://nodejs.org/
echo 2. Cierra esta ventana y abre una nueva ventana de CMD.
echo 3. Ejecuta otra vez 00_COMPROBAR_NODE.bat
echo.
echo Alternativa en CMD si tienes winget:
echo     winget install OpenJS.NodeJS.LTS

:FIN
echo.
pause
endlocal
