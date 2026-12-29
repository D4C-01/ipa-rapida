$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
. (Join-Path $PSScriptRoot 'PERFIL_CLOUDFLARE_AISLADO.ps1')

function Run-Wrangler([string[]]$CommandArgs) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $lines = @(& node.exe $script:Wrangler @CommandArgs 2>&1 | ForEach-Object { $_.ToString() })
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
  $output = $lines -join "`n"
  if ($code -ne 0) { throw "Wrangler fallo: $($CommandArgs -join ' ')`n$output" }
  return $output
}

try {
  Set-DarkResetCloudflareProfile
  $script:Wrangler = Get-DarkResetWrangler
  $config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'wrangler.toml') -Raw -Encoding UTF8
  $dbid = 'da7e4c5b-2a1d-4110-8ca3-ad1376a7cada'
  if ($config -notmatch [regex]::Escape($dbid) -or
      $config -notmatch '(?m)^database_name\s*=\s*"darkrest"\s*$' -or
      $config -notmatch '(?m)^binding\s*=\s*"DB"\s*$' -or
      $config -notmatch '(?m)^name\s*=\s*"darkrest-api-v2"\s*$') {
    throw 'La configuracion no coincide con Worker darkrest-api-v2 / D1 darkrest / UUID esperado. No se hicieron cambios.'
  }

  Write-Host 'DARK RESET: diagnostico de la tabla colaboradores' -ForegroundColor Cyan
  Write-Host 'La verificacion no modifica bases ni secrets.'
  $d1List = Run-Wrangler -CommandArgs @('d1','list')
  if ($d1List.IndexOf($dbid,[StringComparison]::OrdinalIgnoreCase) -lt 0) {
    throw "D1 $dbid no aparece en esta cuenta aislada. No se hizo ningun cambio."
  }

  $sql = "SELECT (SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='colaboradores') AS tabla_colaboradores, (SELECT COUNT(*) FROM pragma_table_info('licenses') WHERE name='colaborador_id') AS columna_licenses, (SELECT COUNT(*) FROM pragma_table_info('colaboradores') WHERE name='password_hash') AS columna_password;"
  $check = Run-Wrangler -CommandArgs @('d1','execute','DB','--remote',"--command=$sql",'--json')
  Write-Host "Comprobacion de esquema:`n$check" -ForegroundColor White
  if ($check -match '"tabla_colaboradores"\s*:\s*1' -and
      $check -match '"columna_licenses"\s*:\s*1' -and
      $check -match '"columna_password"\s*:\s*1') {
    Write-Host 'Esquema de colaboradores presente. No se requiere migracion.' -ForegroundColor Green
    Write-Host 'Si sigue server_error, abre otra terminal con 08_VER_ERRORES_COLABORADORES.bat e intenta crear el colaborador.' -ForegroundColor Yellow
    exit 0
  }
  if ($check -notmatch '"tabla_colaboradores"' -or $check -notmatch '"columna_licenses"') {
    throw 'No fue posible analizar de forma fiable el esquema de D1. No se aplicaron migraciones.'
  }
  Write-Host 'Falta la migracion 0008 o parte de su esquema. Se necesita respaldo antes de aplicar cambios.' -ForegroundColor Yellow
  $confirmation = Read-Host 'Para respaldar y aplicar migraciones pendientes escribe REPARAR_COLABORADORES'
  if ($confirmation -cne 'REPARAR_COLABORADORES') { Write-Host 'Cancelado. Sin cambios.'; exit 0 }

  $backupDir = Join-Path $PSScriptRoot 'respaldos'
  New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
  $filename = 'ANTES_COLABORADORES_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.sql'
  $relative = 'respaldos/' + $filename
  $full = Join-Path $backupDir $filename
  Write-Host '[1/3] Exportando copia de seguridad D1 darkrest...' -ForegroundColor Cyan
  Run-Wrangler -CommandArgs @('d1','export','DB','--remote',"--output=$relative") | Write-Host
  if (-not (Test-Path -LiteralPath $full) -or (Get-Item -LiteralPath $full).Length -lt 100) {
    throw 'El archivo de respaldo falta o esta vacio. No se aplicaron migraciones.'
  }
  Write-Host "Respaldo creado: $full" -ForegroundColor Green
  Write-Host '[2/3] Aplicando UNICAMENTE migraciones pendientes a D1 darkrest...' -ForegroundColor Cyan
  Run-Wrangler -CommandArgs @('d1','migrations','apply','DB','--remote') | Write-Host
  Write-Host '[3/3] Comprobando el esquema actualizado...' -ForegroundColor Cyan
  $after = Run-Wrangler -CommandArgs @('d1','execute','DB','--remote',"--command=$sql",'--json')
  Write-Host $after
  if ($after -notmatch '"tabla_colaboradores"\s*:\s*1' -or
      $after -notmatch '"columna_licenses"\s*:\s*1' -or
      $after -notmatch '"columna_password"\s*:\s*1') {
    throw 'Las migraciones terminaron, pero la tabla colaboradores sigue incompleta. Revisa los mensajes anteriores.'
  }
  Write-Host 'LISTO: colaboradores y licenses.colaborador_id estan disponibles.' -ForegroundColor Green
  Write-Host 'No se han borrado licencias, cambiado secretos ni publicado el Worker.' -ForegroundColor Green
} catch {
  Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
  exit 1
}
