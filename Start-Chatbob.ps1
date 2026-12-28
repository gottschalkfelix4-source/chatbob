[CmdletBinding()]
param(
    [switch]$NoBuild,
    [switch]$ChatOnly,
    [switch]$WithCode,
    [switch]$WithVoice,
    [switch]$WithTls
)

. (Join-Path $PSScriptRoot 'deploy/LocalDocker.ps1')
Push-Location -LiteralPath $PSScriptRoot
try {
    $project = @('-f', 'compose.yaml')
    if ($WithVoice) { $project += @('-f', 'deploy/voice/compose.yaml') }
    if ($WithTls) { $project += @('-f', 'deploy/proxy.yaml') }
    if ($WithCode) { $project += @('--profile', 'code') }
    $json = docker compose @project config --format json
    if ($LASTEXITCODE -ne 0) { throw 'Compose-Konfiguration pruefen.' }
    $app = ($json | ConvertFrom-Json).services.app
    $port = $app.ports[0].published
    $cfg = $app.environment
    if ($cfg.CHATBOB_DATA -notmatch '^/data/[a-zA-Z0-9_-]+$') {
        throw 'CHATBOB_SLOT muss ein einzelner Verzeichnisname sein.'
    }
    $prefix = ([string]$cfg.CHATBOB_PREFIX).TrimEnd('/')
    if ($prefix -notmatch '^(/[a-zA-Z0-9_-]+)*$') {
        throw 'CHATBOB_PREFIX muss mit / beginnen. Beispiel /chatbob'
    }
    $public = ([string]$cfg.CHATBOB_ORIGIN).TrimEnd('/')
    if ($cfg.CHATBOB_HTTPS -eq '1') {
        if ($public -notmatch '^https://[a-zA-Z0-9.-]+(:[0-9]+)?$') {
            throw 'CHATBOB_ORIGIN muss die oeffentliche HTTPS-Adresse ohne Pfad enthalten.'
        }
    } elseif ($public -match '^https://') {
        throw 'Fuer HTTPS auch CHATBOB_HTTPS=1 setzen.'
    }
    if (-not $public) { $public = "http://127.0.0.1:$port" }
    $options = @('up', '-d', '--wait', '--wait-timeout', '120')
    if ($NoBuild) { $options += @('--no-build', '--pull', 'never') }
    else { $options += '--build' }
    if ($ChatOnly) {
        $options += 'app'
        if ($WithCode) { $options += 'code' }
        if ($WithVoice) { $options += 'voice' }
        if ($WithTls) { $options += 'tls' }
    }
    docker compose @project @options
    if ($LASTEXITCODE -ne 0) { throw 'Start fehlgeschlagen. Mit docker compose ps und docker compose logs --tail 40 pruefen.' }
    Write-Output "Chatbob ist bereit. $public$prefix/"
    Write-Output 'Einmaligen Einrichtungscode bei Bedarf lokal abrufen'
    Write-Output "docker compose $project exec app python -m server.maintenance setup-code"
}
finally {
    Pop-Location
}
