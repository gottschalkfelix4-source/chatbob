[CmdletBinding()]
param([switch]$WithTls)

. (Join-Path $PSScriptRoot 'deploy/LocalDocker.ps1')
Push-Location -LiteralPath $PSScriptRoot
try {
    $project = @('-f', 'compose.yaml')
    if (Test-Path -LiteralPath 'deploy/voice/compose.yaml') {
        $project += @('-f', 'deploy/voice/compose.yaml')
    }
    if ($WithTls) { $project += @('-f', 'deploy/proxy.yaml') }
    docker compose @project --profile code stop
    if ($LASTEXITCODE -ne 0) { throw 'Stopp fehlgeschlagen. Bitte docker compose ps pruefen.' }
    Write-Output 'Chatbob gestoppt. Daten und Sicherungen bleiben erhalten.'
}
finally {
    Pop-Location
}
