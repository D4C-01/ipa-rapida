$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
. (Join-Path $PSScriptRoot 'PERFIL_CLOUDFLARE_AISLADO.ps1')
try {
    Set-DarkResetCloudflareProfile
    $wrangler = Get-DarkResetWrangler
    $folder = Join-Path $PSScriptRoot 'respaldos'
    New-Item -Path $folder -ItemType Directory -Force | Out-Null
    $file = 'respaldos/DARKREST_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.sql'
    Write-Host 'Respaldando SOLO D1 darkrest de esta cuenta nueva...' -ForegroundColor Cyan
    & node.exe $wrangler d1 export DB --remote "--output=$file"
    if ($LASTEXITCODE -ne 0) { throw 'Fallo respaldo. No se ha publicado nada.' }
    if (-not (Test-Path -LiteralPath $file)) { throw 'No aparecio el archivo del respaldo.' }
    Write-Host "Respaldo guardado: $file" -ForegroundColor Green
} catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
