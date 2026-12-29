$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
. (Join-Path $PSScriptRoot 'PERFIL_CLOUDFLARE_AISLADO.ps1')

function Run-DarkResetWrangler([string[]]$ArgsToRun) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $lines = @(& node.exe $script:wrangler @ArgsToRun 2>&1 | ForEach-Object { $_.ToString() })
        $exitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $old
    }
    $output = $lines -join "`n"
    if ($exitCode -ne 0) {
        throw "Wrangler fallo (codigo $exitCode): $($ArgsToRun -join ' ')`n$output"
    }
    return $output
}

try {
    Set-DarkResetCloudflareProfile
    $script:wrangler = Get-DarkResetWrangler
    $config = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot 'wrangler.toml')
    $databaseId = 'da7e4c5b-2a1d-4110-8ca3-ad1376a7cada'
    if ($config -notmatch '(?m)^name\s*=\s*"darkrest-api-v2"\s*$' -or
        $config -notmatch '(?m)^database_name\s*=\s*"darkrest"\s*$' -or
        $config -notmatch '(?m)^binding\s*=\s*"DB"\s*$' -or
        $config -notmatch ('(?m)^database_id\s*=\s*"' + [regex]::Escape($databaseId) + '"\s*$')) {
        throw 'Configuracion inesperada de Worker/D1. No se publico nada.'
    }

    Write-Host 'Verificando la cuenta aislada y D1 darkrest...' -ForegroundColor Cyan
    $null = Run-DarkResetWrangler -ArgsToRun @('whoami')
    $d1 = Run-DarkResetWrangler -ArgsToRun @('d1', 'list')
    if ($d1.IndexOf($databaseId, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
        throw "Esta cuenta no tiene acceso a D1 darkrest ($databaseId). No se publico nada."
    }
    Write-Host 'D1 darkrest verificada. Esta publicacion NO borra datos, NO ejecuta migraciones y NO cambia secretos. Las eliminaciones se hacen despues manualmente desde el panel.' -ForegroundColor Green
    $answer = Read-Host 'Para publicar SOLO este cambio visual escribe PUBLICAR_INTERFAZ'
    if ($answer -cne 'PUBLICAR_INTERFAZ') { throw 'Cancelado por el usuario; no se publico nada.' }

    Write-Host 'Desplegando darkrest-api-v2...' -ForegroundColor Cyan
    Write-Host (Run-DarkResetWrangler -ArgsToRun @('deploy'))
    Write-Host 'Publicacion terminada. Comprueba que en /colaboradores ya no se muestre el enlace Administrador.' -ForegroundColor Green
} catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
