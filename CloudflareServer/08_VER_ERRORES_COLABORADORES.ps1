$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
. (Join-Path $PSScriptRoot 'PERFIL_CLOUDFLARE_AISLADO.ps1')
try {
  Set-DarkResetCloudflareProfile
  $wrangler = Get-DarkResetWrangler
  Write-Host 'Logs en vivo del Worker darkrest-api-v2.' -ForegroundColor Cyan
  Write-Host 'Deja esta ventana abierta; en otra ventana intenta crear el colaborador.'
  Write-Host 'Comparte solo el mensaje de error, sin claves, contrasenas ni tokens.' -ForegroundColor Yellow
  & node.exe $wrangler tail darkrest-api-v2 --format pretty
  if ($LASTEXITCODE -ne 0) { throw 'No se pudo consultar el log remoto.' }
} catch {
  Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
  exit 1
}
