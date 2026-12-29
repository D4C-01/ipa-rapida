$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
. (Join-Path $PSScriptRoot 'PERFIL_CLOUDFLARE_AISLADO.ps1')
try {
    Set-DarkResetCloudflareProfile
    $wrangler = Get-DarkResetWrangler
    Write-Host 'DARK RESET - SECRETOS DE UN SERVIDOR NUEVO' -ForegroundColor Cyan
    Write-Host 'No se reutilizan secretos de otros proyectos.'
    Write-Host 'IMPORTANTE: si este Worker ya tiene licencias creadas, NO reemplaces LICENSE_PEPPER.' -ForegroundColor Yellow
    Write-Host 'Cambiar LICENSE_PEPPER invalida claves existentes y dificulta descifrar sus copias.' -ForegroundColor Yellow
    Write-Host 'Cambiar SESSION_SECRET cerrara sesiones administrativas.' -ForegroundColor Yellow
    $confirm = Read-Host 'Si es un servidor NUEVO sin licencias, escribe SECRETOS_NUEVOS'
    if ($confirm -cne 'SECRETOS_NUEVOS') { throw 'Operacion cancelada: no se cambio ningun secreto.' }
    foreach ($secretName in @('ADMIN_PASSWORD','SESSION_SECRET','LICENSE_PEPPER')) {
        Write-Host ''
        Write-Host "Configurando $secretName" -ForegroundColor Cyan
        Write-Host 'Wrangler pedira el valor. Usa claves fuertes y guardalas en un gestor seguro.'
        & node.exe $wrangler secret put $secretName
        if ($LASTEXITCODE -ne 0) { throw "No se pudo guardar $secretName; deteniendo." }
    }
    Write-Host ''
    Write-Host 'Secretos enviados. Ahora prueba 06_DIAGNOSTICAR_URL_WORKER.bat' -ForegroundColor Green
} catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
