$ErrorActionPreference = 'Stop'
$base = 'https://darkrest-api-v2.darkreset.workers.dev'
Write-Host 'DARK RESET - comprobacion del Worker publico' -ForegroundColor Cyan
Write-Host $base
Write-Host ''
foreach ($path in @('/health', '/admin')) {
    $url = $base + $path
    Write-Host "Comprobando: $url" -ForegroundColor Yellow
    try {
        # REST devuelve JSON en /health o HTML en /admin.
        $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 25
        Write-Host "HTTP $([int]$r.StatusCode)" -ForegroundColor Green
        if ($path -eq '/health') { Write-Host ($r.Content | Out-String) }
        else { Write-Host 'Panel accesible: abre /admin desde un navegador.' }
    } catch {
        $resp = $_.Exception.Response
        if ($resp) {
            Write-Host "HTTP $([int]$resp.StatusCode)" -ForegroundColor Red
            try {
                $reader = New-Object IO.StreamReader($resp.GetResponseStream())
                Write-Host ($reader.ReadToEnd())
                $reader.Dispose()
            } catch { Write-Host $_.Exception.Message }
        } else { Write-Host $_.Exception.Message -ForegroundColor Red }
    }
    Write-Host ''
}
Write-Host 'Diagnostico: 200 + status=ready significa servidor configurado.' -ForegroundColor Cyan
Write-Host '503 configuration_incomplete: configurar secretos o el binding DB.'
Write-Host '503 migrations_pending: aplicar migraciones de D1.'
Write-Host '404 / DNS: verificar que el Worker se haya desplegado en ESA cuenta.'
Write-Host 'Este archivo no cambia Cloudflare, no modifica D1 y no publica nada.'
