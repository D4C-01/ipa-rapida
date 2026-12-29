$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
. (Join-Path $PSScriptRoot 'PERFIL_CLOUDFLARE_AISLADO.ps1')

function Run-Wrangler([string[]]$Arguments) {
    $before = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $lines = @(& node.exe $script:wrangler @Arguments 2>&1 | ForEach-Object { $_.ToString() })
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $before
    }
    $result = $lines -join "`n"
    if ($code -ne 0) { throw "Wrangler fallo ($code): $($Arguments -join ' ')`n$result" }
    return $result
}

function Read-KVList() {
    $output = Run-Wrangler -Arguments @('kv', 'namespace', 'list')
    $clean = [regex]::Replace($output, '\x1b\[[0-9;]*[A-Za-z]', '')
    $start = $clean.IndexOf('[')
    $end = $clean.LastIndexOf(']')
    if ($start -lt 0 -or $end -le $start) {
        throw "No pude leer la lista JSON de KV. No se creara ninguno para evitar duplicados.`n$output"
    }
    $jsonText = $clean.Substring($start, $end - $start + 1)
    try { return @($jsonText | ConvertFrom-Json) }
    catch { throw "La lista de KV no devolvio JSON valido. No se creara ninguno.`n$output" }
}

function Get-BindingId([string]$Toml) {
    $blocks = [regex]::Matches($Toml, '(?ms)^\s*\[\[kv_namespaces\]\](.*?)(?=^\s*\[|\z)')
    foreach ($block in $blocks) {
        $part = $block.Groups[1].Value
        if ($part -match '(?m)^\s*binding\s*=\s*"PATCH_KV"\s*$') {
            $idMatch = [regex]::Match($part, '(?im)^\s*id\s*=\s*"([0-9a-f]{32})"\s*$')
            if (-not $idMatch.Success) { throw 'PATCH_KV existe en TOML, pero su id falta o es invalido. No se cambio nada.' }
            return $idMatch.Groups[1].Value
        }
    }
    return ''
}

try {
    Set-DarkResetCloudflareProfile
    $script:wrangler = Get-DarkResetWrangler
    $tomlPath = Join-Path $PSScriptRoot 'wrangler.toml'
    $toml = [IO.File]::ReadAllText($tomlPath)
    $d1id = 'da7e4c5b-2a1d-4110-8ca3-ad1376a7cada'
    if ($toml -notmatch '(?m)^name\s*=\s*"darkrest-api-v2"\s*$' -or
        $toml -notmatch '(?m)^database_name\s*=\s*"darkrest"\s*$' -or
        $toml -notmatch '(?m)^binding\s*=\s*"DB"\s*$' -or
        $toml -notmatch ('(?m)^database_id\s*=\s*"' + [regex]::Escape($d1id) + '"\s*$')) {
        throw 'Worker o D1 no coincide con DARK RESET. No se hizo ningun cambio.'
    }
    Write-Host 'DARK RESET - REPARAR PATCH_KV' -ForegroundColor Cyan
    Write-Host 'No se modifica D1, licencias, colaboradores ni secretos.' -ForegroundColor Yellow
    Write-Host 'Usando sesion aislada de Cloudflare de DARK RESET.'
    Write-Host (Run-Wrangler -Arguments @('whoami'))
    $d1List = Run-Wrangler -Arguments @('d1','list')
    if ($d1List.IndexOf($d1id,[StringComparison]::OrdinalIgnoreCase) -lt 0) {
        throw "La cuenta no tiene acceso a D1 darkrest ($d1id). No se publico nada."
    }
    Write-Host 'D1 verificada. Buscando namespace KV...' -ForegroundColor Green
    $namespaces = @(Read-KVList)
    $wantedTitle = 'darkrest-api-v2-PATCH_KV'
    $existing = @($namespaces | Where-Object { $_ -and $_.title -eq $wantedTitle })
    if ($existing.Count -gt 1) { throw 'Hay varios namespaces con el mismo nombre. Revisa Cloudflare antes de continuar.' }
    $id = Get-BindingId $toml
    if ($id) {
        $matched = @($namespaces | Where-Object { $_ -and $_.id -eq $id })
        if ($matched.Count -ne 1) {
            throw "PATCH_KV esta configurado con id $id pero el namespace NO aparece en esta cuenta. No se modifico nada."
        }
        Write-Host "El binding PATCH_KV ya existe: $id" -ForegroundColor Green
    } else {
        if ($existing.Count -eq 1) {
            $id = [string]$existing[0].id
            if ($id -notmatch '^[0-9a-fA-F]{32}$') { throw 'La lista de KV devolvio un ID invalido.' }
            Write-Host "Se reutilizara el namespace existente ${wantedTitle}: $id" -ForegroundColor Green
        } else {
            Write-Host "No existe $wantedTitle. Se creara un namespace KV NUEVO y vacio." -ForegroundColor Yellow
            $confirm = Read-Host 'Para crearlo escribe CREAR_PATCH_KV'
            if ($confirm -cne 'CREAR_PATCH_KV') { throw 'Cancelado. Nada se publico.' }
            $created = Run-Wrangler -Arguments @('kv','namespace','create','PATCH_KV')
            Write-Host $created
            # Wrangler puede agregar el binding al TOML automaticamente.
            $toml = [IO.File]::ReadAllText($tomlPath)
            $id = Get-BindingId $toml
            if (-not $id) {
                # Si Wrangler no modifica el TOML, leer el ID devuelto al crear.
                $idMatch = [regex]::Match($created, '(?i)\bid\b\s*[=:]\s*["'']?([0-9a-f]{32})')
                if ($idMatch.Success) { $id = $idMatch.Groups[1].Value }
            }
            if (-not $id) {
                $namespaces = @(Read-KVList)
                $matches = @($namespaces | Where-Object { $_ -and $_.title -eq $wantedTitle })
                if ($matches.Count -ne 1) {
                    throw 'KV posiblemente creado pero su ID no pudo verificarse. Consulta la lista de KV antes de repetir el comando para evitar duplicados.'
                }
                $id = [string]$matches[0].id
            }
            if ($id -notmatch '^[0-9a-fA-F]{32}$') { throw 'ID KV invalido. No se publico nada.' }
        }
        # Escribimos solo la seccion KV. Conserva D1, Worker, triggers y demas opciones.
        $toml = [IO.File]::ReadAllText($tomlPath)
        $current = Get-BindingId $toml
        if (-not $current) {
            $backup = "$tomlPath.backup_$(Get-Date -Format yyyyMMdd_HHmmss)"
            Copy-Item -LiteralPath $tomlPath -Destination $backup -ErrorAction Stop
            $addition = "`r`n`r`n[[kv_namespaces]]`r`nbinding = `"PATCH_KV`"`r`nid = `"$id`"`r`n"
            [IO.File]::WriteAllText($tomlPath,$toml.TrimEnd() + $addition,(New-Object System.Text.UTF8Encoding($false)))
            Write-Host "Binding PATCH_KV agregado; copia de TOML: $backup" -ForegroundColor Green
        } elseif ($current -ne $id) {
            throw 'Wrangler agrego un binding KV diferente al namespace verificado. Comprueba la configuracion; nada se publico.'
        }
    }
    Write-Host "PATCH_KV esta asociado al ID: $id" -ForegroundColor Green
    Write-Host 'La proxima accion PUBLICARA el Worker con el binding, SIN migraciones D1 y SIN cambio de secretos.' -ForegroundColor Yellow
    $confirmDeploy = Read-Host 'Para publicar escribe PUBLICAR_KV'
    if ($confirmDeploy -cne 'PUBLICAR_KV') { throw 'Configuracion local preparada; publicacion cancelada.' }
    Write-Host (Run-Wrangler -Arguments @('deploy'))
    Write-Host 'PUBLICACION COMPLETADA. Abre /admin > Actualizar parches y recarga.' -ForegroundColor Green
    Write-Host 'Si el KV es nuevo, todavia estara vacio. Debes subir tus archivos desde el panel.'
} catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
