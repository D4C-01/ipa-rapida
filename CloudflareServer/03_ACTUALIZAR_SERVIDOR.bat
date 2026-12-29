@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title DARK RESET - ACTUALIZAR SERVIDOR CON D1 EXACTA

echo ================================================
echo  DARK RESET - SERVIDOR INDEPENDIENTE

echo  Worker: darkrest-api-v2

echo  D1: darkrest (da7e4c5b-2a1d-4110-8ca3-ad1376a7cada)

echo ================================================
echo.
echo Este script NO crea ni reemplaza D1. Usa solo el UUID indicado.
echo Si Cloudflare no encuentra ese UUID, la instalacion se detiene sin publicar.
echo.
where powershell.exe >nul 2>&1
if errorlevel 1 (
  echo ERROR: Windows PowerShell no disponible.
  goto FIN
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0INSTALAR_KV_Y_ACTUALIZAR.ps1"
if errorlevel 1 (
  echo ERROR: No se completo el despliegue.
  goto FIN
)
echo.
echo Worker publicado. Copia la URL HTTPS NUEVA indicada por Wrangler.
echo Abre /admin en esa URL cuando hayas configurado los secretos.
:FIN
echo.
pause
endlocal
