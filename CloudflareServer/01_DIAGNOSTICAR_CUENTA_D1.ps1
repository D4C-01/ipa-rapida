$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
. (Join-Path $PSScriptRoot 'PERFIL_CLOUDFLARE_AISLADO.ps1')
try {
    Set-DarkResetCloudflareProfile
    $wrangler = Get-DarkResetWrangler
    Write-Host '=== CUENTA AISLADA DARK RESET ==='
    & node.exe $wrangler whoami
    if ($LASTEXITCODE -ne 0) { throw 'Debes iniciar sesion usando 02_INICIAR_SESION_CLOUDFLARE_NUEVA.bat' }
    Write-Host '=== BASES D1 DISPONIBLES EN ESTA CUENTA ==='
    & node.exe $wrangler d1 list
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo listar D1 en esta cuenta.' }
    Write-Host ''
    Write-Host 'El servidor SOLO usa: darkrest / da7e4c5b-2a1d-4110-8ca3-ad1376a7cada' -ForegroundColor Cyan
    Write-Host 'Si ese UUID no sale en la lista, NO ejecutes el despliegue.' -ForegroundColor Yellow
} catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
