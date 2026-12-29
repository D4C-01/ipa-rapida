# Configuracion aislada: no se utilizan las sesiones globales de Wrangler.
# La sesion de DARK RESET se almacena SOLO en la carpeta privada del usuario.
function Set-DarkResetCloudflareProfile {
    if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA no esta disponible; ejecuta desde Windows.' }
    $privateBase = Join-Path $env:LOCALAPPDATA 'DARK_RESET_Cloudflare'
    $env:XDG_CONFIG_HOME = Join-Path $privateBase 'xdg_config'
    $env:XDG_CACHE_HOME = Join-Path $privateBase 'xdg_cache'
    foreach ($name in @('CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_KEY', 'CLOUDFLARE_EMAIL', 'CLOUDFLARE_ACCOUNT_ID', 'CF_API_TOKEN', 'CF_API_KEY', 'CF_EMAIL', 'CF_ACCOUNT_ID')) {
        Remove-Item -Path "Env:$name" -ErrorAction SilentlyContinue
    }
    $env:WRANGLER_SEND_METRICS = 'false'
    New-Item -Path $env:XDG_CONFIG_HOME -ItemType Directory -Force | Out-Null
    New-Item -Path $env:XDG_CACHE_HOME -ItemType Directory -Force | Out-Null
    Write-Host 'Autenticacion aislada DARK RESET (no usa las credenciales globales).' -ForegroundColor Cyan
}

function Get-DarkResetWrangler {
    $wrangler = Join-Path $PSScriptRoot 'node_modules\wrangler\bin\wrangler.js'
    if (-not (Test-Path -LiteralPath $wrangler)) {
        Write-Host 'Instalando Wrangler local para DARK RESET...'
        & npm.cmd install --no-audit --no-fund | Out-Host
        if ($LASTEXITCODE -ne 0) { throw 'No se pudo instalar Wrangler local.' }
    }
    if (-not (Test-Path -LiteralPath $wrangler)) { throw 'Wrangler local no encontrado.' }
    return $wrangler
}
