$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
. (Join-Path $PSScriptRoot 'PERFIL_CLOUDFLARE_AISLADO.ps1')
try {
    Set-DarkResetCloudflareProfile
    $wrangler = Get-DarkResetWrangler
    Write-Host ''
    Write-Host 'Inicia sesion en LA CUENTA DE CLOUDFLARE QUE CONTIENE TU D1 darkrest.' -ForegroundColor Yellow
    Write-Host 'No se borran ni modifican las sesiones de otros proyectos.'
    & node.exe $wrangler login
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo iniciar sesion.' }
    Write-Host ''
    & node.exe $wrangler whoami
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo verificar la nueva sesion.' }
    Write-Host ''
    Write-Host 'Revisa el correo y la cuenta que aparecen arriba.' -ForegroundColor Yellow
    Write-Host 'Si aun sale la cuenta anterior, selecciona otra cuenta en el navegador o usa una sesion privada.' -ForegroundColor Yellow
    Write-Host 'Despues ejecuta 01_DIAGNOSTICAR_CUENTA_D1.bat y confirma el UUID exacto.'
} catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
