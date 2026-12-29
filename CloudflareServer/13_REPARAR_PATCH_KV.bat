@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo DARK RESET - CORREGIR kv_not_configured (PATCH_KV)
echo No crea ni modifica D1 y no borra licencias.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp013_REPARAR_PATCH_KV.ps1"
if errorlevel 1 (
  echo.
  echo ERROR: revisa el mensaje anterior.
) else (
  echo.
  echo PATCH_KV: proceso completado.
)
pause
