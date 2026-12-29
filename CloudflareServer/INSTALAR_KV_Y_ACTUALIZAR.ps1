$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
. (Join-Path $PSScriptRoot 'PERFIL_CLOUDFLARE_AISLADO.ps1')
Set-DarkResetCloudflareProfile

# Correccion PRO 2.8.1: no usa npx para consultar namespaces y no confunde
# avisos de npm / Wrangler en stderr con errores reales de la CLI.
function Run-External([scriptblock]$Call, [string]$Step) {
  $before = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & $Call
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $before }
  if ($code -ne 0) { throw "Fallo $Step (codigo $code). Revisa el mensaje anterior." }
}
function Run-Wrangler([string[]]$Arguments) {
  $before = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    # Capturamos ambos flujos como texto, sin activar NativeCommandError
    # en Windows PowerShell 5.1 cuando una CLI escribe avisos en stderr.
    $lines = @(& node.exe $script:WranglerScript @Arguments 2>&1 | ForEach-Object { $_.ToString() })
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $before }
  $result = $lines -join "`n"
  if ($code -ne 0) {
    throw "Wrangler fallo (codigo $code) en: $($Arguments -join ' ')`n$result"
  }
  return $result
}
function Get-NamespaceIdFromConfig([string]$Config) {
  $blocks = [regex]::Matches($Config, '(?ms)^\s*\[\[kv_namespaces\]\](.*?)(?=^\s*\[|\z)')
  foreach ($block in $blocks) {
    $part = $block.Groups[1].Value
    if ($part -match '(?m)^\s*binding\s*=\s*"PATCH_KV"\s*$') {
      $idMatch = [regex]::Match($part, '(?im)^\s*id\s*=\s*"([0-9a-f]{32})"\s*$')
      if ($idMatch.Success) { return $idMatch.Groups[1].Value }
    }
  }
  return ''
}
try {
  Write-Host 'DARK RESET: actualizacion del Worker con D1 darkrest EXISTENTE.' -ForegroundColor Cyan
  Write-Host 'Solo se usara D1 darkrest con el ID exacto configurado. NO se crean bases D1.' -ForegroundColor Yellow
  Write-Host 'ATENCION: si ya existe un Worker con el nombre darkrest-api-v2 en tu cuenta, este comando lo actualizara.' -ForegroundColor Yellow
  $confirmacionD1 = Read-Host 'Para continuar escribe ACTUALIZAR_DARKREST'
  if ($confirmacionD1 -cne 'ACTUALIZAR_DARKREST') { throw 'Cancelado: no se publico el Worker.' }

  Write-Host '[1/6] Comprobando Node.js, Wrangler y D1...'  
  if (-not (Get-Command node.exe -ErrorAction SilentlyContinue) -or -not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    throw 'Node.js o npm no encontrado. Instala Node.js LTS desde https://nodejs.org/ y abre una nueva ventana.'
  }
  $script:WranglerScript = Join-Path $PSScriptRoot 'node_modules\wrangler\bin\wrangler.js'
  if (-not (Test-Path -LiteralPath $script:WranglerScript)) {
    Write-Host 'Instalando dependencias (npm)...'
    Run-External { & npm.cmd install --no-audit --no-fund } 'npm install'
  }
  if (-not (Test-Path -LiteralPath $script:WranglerScript)) {
    throw 'Wrangler no se instalo correctamente. Revisa npm install.'
  }
  $version = Run-Wrangler -Arguments @('--version')
  Write-Host "Wrangler: $($version.Trim())"

  $tomlPath = Join-Path $PSScriptRoot 'wrangler.toml'
  $toml = Get-Content -LiteralPath $tomlPath -Raw -Encoding UTF8
  if ($toml -notmatch '(?m)^database_name\s*=\s*"darkrest"\s*$' -or
      $toml -notmatch '(?m)^binding\s*=\s*"DB"\s*$') {
    throw 'wrangler.toml debe usar D1 darkrest con binding DB.'
  }
  $dbMatch = [regex]::Match($toml, '(?m)^database_id\s*=\s*"([0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})"\s*$')
  if (-not $dbMatch.Success) { throw 'wrangler.toml no tiene un database_id D1 valido.' }
  $databaseID = $dbMatch.Groups[1].Value
  if ($toml -notmatch '(?m)^name\s*=\s*"darkrest-api-v2"\s*$') { throw 'No se encontro el nombre NUEVO del Worker esperado.' }

  # Prevalidacion estricta: sin cambiar D1, sin crear otra y sin publicar si
  # Cloudflare no muestra EXACTAMENTE el UUID solicitado por el propietario.
  $expectedD1ID = 'da7e4c5b-2a1d-4110-8ca3-ad1376a7cada'
  if ($databaseID -cne $expectedD1ID) {
    throw "El database_id NO coincide con el solicitado: $expectedD1ID. No se cambio la configuracion."
  }
  Write-Host '[D1] Verificando cuenta Cloudflare y existencia de la D1 exacta...' -ForegroundColor Cyan
  $identity = Run-Wrangler -Arguments @('whoami')
  Write-Host $identity
  $databases = Run-Wrangler -Arguments @('d1', 'list')
  Write-Host $databases
  $databaseListPlain = [regex]::Replace($databases, '\x1b\[[0-9;]*[A-Za-z]', '')
  if ($databaseListPlain.IndexOf($expectedD1ID, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
    throw @"
D1 no accesible en esta cuenta Cloudflare (ERROR 7404).
Nombre solicitado: darkrest
UUID solicitado: $expectedD1ID
NO se creo ninguna D1 y NO se publico el Worker.
Comprueba en Cloudflare > Storage & databases > D1 que la base exista
con ESE UUID y que Wrangler este conectado a la cuenta correcta.
El UUID no puede crearse manualmente ni asignarse a una D1 nueva.
"@
  }
  if (-not [regex]::IsMatch($databaseListPlain, '(?i)\bdarkrest\b')) {
    throw 'El UUID aparece pero el nombre darkrest no. Confirma la base en Cloudflare antes de desplegar.'
  }
  Write-Host "D1 darkrest accesible con UUID exacto: $expectedD1ID" -ForegroundColor Green
  $id = Get-NamespaceIdFromConfig $toml
  if (-not $id) {
    Write-Host '[2/6] Buscando o creando namespace KV...'
    $result = Run-Wrangler -Arguments @('kv','namespace','list')
    $withoutAnsi = [regex]::Replace($result, '\x1b\[[0-9;]*[A-Za-z]', '')
    $jsonMatch = [regex]::Match($withoutAnsi, '(?s)\[\s*(?:\{.*?\}\s*(?:,\s*\{.*?\}\s*)*)?\]')
    if (-not $jsonMatch.Success) {
      throw "Wrangler respondio, pero no devolvio la lista de KV en JSON. No se creara un namespace duplicado.`n$result"
    }
    try { $existing = @($jsonMatch.Value | ConvertFrom-Json) }
    catch { throw "No se pudo leer la lista de KV. No se creara un namespace duplicado.`n$result" }
    $found = @($existing | Where-Object { $_.title -eq 'darkrest-api-v2-PATCH_KV' } | Select-Object -First 1)
    if ($found.Count -gt 0 -and [string]$found[0].id -match '^[0-9a-fA-F]{32}$') {
      $id = [string]$found[0].id
      Write-Host 'Se reutilizara el namespace KV propio de darkrest-api-v2.'
    } else {
      Write-Host 'Creando un namespace KV nuevo y exclusivo para darkrest-api-v2...'
      $created = Run-Wrangler -Arguments @('kv','namespace','create','PATCH_KV')
      $match = [regex]::Match($created, '(?i)\bid\s*[=:]\s*["'']?([0-9a-f]{32})')
      if (-not $match.Success) { $match = [regex]::Match($created, '(?i)"id"\s*:\s*"([0-9a-f]{32})"') }
      if ($match.Success) { $id = $match.Groups[1].Value }
      # Wrangler puede haber actualizado wrangler.toml automaticamente.
      $toml = Get-Content -LiteralPath $tomlPath -Raw -Encoding UTF8
      $idFromConfig = Get-NamespaceIdFromConfig $toml
      if ($idFromConfig) { $id = $idFromConfig }
      if (-not $id) {
        throw "KV posiblemente creado, pero no pude recuperar su ID. Consulta Cloudflare; vuelve a ejecutar este instalador para reutilizarlo.`n$created"
      }
    }
    # No duplicar binding si Wrangler ya lo agrego.
    $toml = Get-Content -LiteralPath $tomlPath -Raw -Encoding UTF8
    $already = Get-NamespaceIdFromConfig $toml
    if (-not $already) {
      if ([regex]::IsMatch($toml, '(?m)^\s*\[\[kv_namespaces\]\]')) {
        throw 'Hay una seccion KV incompleta en wrangler.toml. Corrigela antes de continuar; no se modifico D1.'
      }
      $toml = $toml.TrimEnd() + "`r`n`r`n[[kv_namespaces]]`r`nbinding = `"PATCH_KV`"`r`nid = `"$id`"`r`n"
      [IO.File]::WriteAllText($tomlPath, $toml, (New-Object System.Text.UTF8Encoding($false)))
    }
    Write-Host "PATCH_KV configurado: $id"
  } else {
    Write-Host '[2/6] PATCH_KV ya configurado. No hace falta crearlo de nuevo.'
  }

  Write-Host '[3/6] Respaldando D1 darkrest EXISTENTE antes de migrar...' -ForegroundColor Cyan
  $folder = Join-Path $PSScriptRoot 'respaldos'
  if (-not (Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Path $folder -Force | Out-Null }
  $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
  $backupName = "ANTES_MIGRACIONES_DARKREST_$stamp.sql"
  $backupRelative = "respaldos/$backupName"
  $backupFull = Join-Path $folder $backupName
  if (Test-Path -LiteralPath $backupFull) { throw 'El nombre del respaldo ya existe. Vuelve a ejecutar.' }
  $export = Run-Wrangler -Arguments @('d1','export','DB','--remote',"--output=$backupRelative")
  Write-Host $export
  if (-not (Test-Path -LiteralPath $backupFull) -or (Get-Item $backupFull).Length -eq 0) {
    throw 'El respaldo D1 no existe o esta vacio. No se aplicaron migraciones.'
  }

  Write-Host '[4/6] Aplicando migraciones pendientes en D1 darkrest...'
  $migrations = Run-Wrangler -Arguments @('d1','migrations','apply','darkrest','--remote')
  Write-Host $migrations

  Write-Host '[5/6] Publicando Worker darkrest-api-v2 con D1 darkrest...'
  $deployment = Run-Wrangler -Arguments @('deploy')
  Write-Host $deployment
  Write-Host '[6/6] Actualizacion completada.' -ForegroundColor Green
  Write-Host "Respaldo guardado en: $backupFull"
  Write-Host 'IMPORTANTE: usa la URL NUEVA mostrada en el despliegue para configurar la APP.'
  Write-Host 'Ejecuta 03_CONFIGURAR_URL_APP_WINDOWS.bat en 02_APP_THEOS con esa URL (sin /admin).'
  Write-Host 'Antes de iniciar sesion configura los nuevos secretos ADMIN_PASSWORD, SESSION_SECRET y LICENSE_PEPPER.'
  Write-Host 'Si antes usaste R2, los archivos deben subirse nuevamente a KV desde el panel.'
} catch {
  Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
  Write-Host 'La instalacion se detuvo. Si no llego a [5/6], no publico una nueva version.' -ForegroundColor Yellow
  exit 1
}
