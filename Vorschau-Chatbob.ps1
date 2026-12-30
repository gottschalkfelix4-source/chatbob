[CmdletBinding()]
param(
    [ValidateSet('Start', 'Stopp', 'Status', 'Code')]
    [string]$Aktion = 'Start',
    [switch]$MitTextmodell,
    [switch]$MitWhisper,
    [switch]$MitBrowser
)

. (Join-Path $PSScriptRoot 'deploy/LocalDocker.ps1')
Push-Location -LiteralPath $PSScriptRoot
try {
    # Never inherit production paths, endpoints, profiles, or tags from the caller.
    if (Get-ChildItem Env: | Where-Object Name -Match '^(CHATBOB_|COMPOSE_)') {
        throw 'Bitte in einer PowerShell ohne CHATBOB_ und COMPOSE_ Variablen starten. Die vorhandene .env bleibt unbenutzt.'
    }
    $name = 'chatbob-vorschau'
    $project = @('-p', $name, '--env-file', 'deploy/preview.env', '-f', 'compose.yaml',
        '-f', 'deploy/voice/compose.yaml', '-f', 'deploy/preview.yaml', '--profile', 'code')
    $running = docker ps --filter "label=com.docker.compose.project=$name" --filter "label=com.docker.compose.service=text" --format '{{.ID}}'
    if ($LASTEXITCODE) { throw 'Laufende Dienste konnten nicht ermittelt werden.' }
    if ($MitTextmodell -or $running -or $Aktion -in @('Status', 'Stopp')) {
        $project += @('-f', 'deploy/model/compose.yaml', '--profile', 'text')
    }
    $speech = docker ps --filter "label=com.docker.compose.project=$name" --filter "label=com.docker.compose.service=whisper" --format '{{.ID}}'
    if ($LASTEXITCODE) { throw 'Laufende Sprachdienste konnten nicht ermittelt werden.' }
    if ($MitWhisper -or $speech -or $Aktion -in @('Status', 'Stopp')) {
        $project += @('-f', 'deploy/voice/whisper.yaml')
    }
    $renderer = docker ps --filter "label=com.docker.compose.project=$name" --filter "label=com.docker.compose.service=browser" --format '{{.ID}}'
    if ($LASTEXITCODE) { throw 'Laufender Browser konnte nicht ermittelt werden.' }
    if ($MitBrowser -or $renderer -or $Aktion -in @('Status', 'Stopp')) {
        $project += @('--profile', 'browser')
    }
    $json = docker compose @project config --format json
    if ($LASTEXITCODE -ne 0) { throw 'Compose-Konfiguration pruefen.' }
    $config = $json | ConvertFrom-Json
    $app = $config.services.app
    $data = @($app.volumes | Where-Object target -eq '/data')
    if ($config.name -ne $name -or $app.ports.Count -ne 1 -or
        $app.ports[0].host_ip -ne '127.0.0.1' -or $app.ports[0].published -ne '8188' -or
        $app.environment.CHATBOB_PREFIX -ne '/vorschau' -or
        $app.environment.CHATBOB_ORIGIN -ne 'http://localhost:8188' -or
        $data.Count -ne 1 -or $data[0].type -ne 'volume' -or $data[0].source -ne 'data' -or
        $config.volumes.data.name -ne ($name + '_data') -or $config.volumes.data.external) {
        throw 'Unerwartete Projekteinstellungen. Vorschau nicht gestartet.'
    }
    switch ($Aktion) {
        'Start' {
            if ($MitBrowser -or $renderer) {
                $browser = $config.services.browser
                $socket = $config.volumes.'browser-bridge'
                $client = @($app.volumes | Where-Object target -eq '/browser-bridge')
                if ($socket.name -ne ($name + '_browser-bridge') -or $socket.external -or
                    $browser.network_mode -ne 'none' -or $browser.ports -or $browser.privileged -or
                    -not $browser.read_only -or $browser.user -ne '10001:10001' -or $browser.cap_add -or
                    $browser.cap_drop -notcontains 'ALL' -or $browser.security_opt -notcontains 'no-new-privileges:true' -or
                    $browser.security_opt -notcontains 'seccomp=./deploy/browser-seccomp.json' -or
                    $browser.volumes.Count -ne 1 -or $browser.volumes[0].type -ne 'volume' -or
                    $browser.volumes[0].source -ne 'browser-bridge' -or $browser.volumes[0].target -ne '/browser-bridge' -or
                    $client.Count -ne 1 -or $client[0].source -ne 'browser-bridge' -or -not $client[0].read_only) {
                    throw 'Unerwartete Einstellungen fuer den isolierten Browser.'
                }
                Write-Output 'Der interaktive Browser startet ohne eigenes Netzwerk. Die Chromium-Sandbox wird geprueft.'
            }
            if ($MitWhisper -or $speech) {
                $recognition = $config.services.whisper
                if (-not $recognition.read_only -or $recognition.ports -or $recognition.volumes -or
                    -not $config.networks.'whisper-internal'.internal -or
                    ($recognition.networks.PSObject.Properties.Name -join ',') -ne 'whisper-internal') {
                    throw 'Unerwartete Einstellungen fuer Whisper.'
                }
                Write-Output 'Whisper wird lokal gebaut. Der erste Build braucht Compiler und ca. 190 MB Modellgewichte.'
            }
            if ($MitTextmodell) {
                $text = $config.services.text
                $volume = $config.volumes.'local-text'
                if ($volume.name -ne ($name + '_local-text') -or $volume.external -or
                    $text.ports -or -not $text.read_only -or $text.volumes.Count -ne 1 -or
                    $text.volumes[0].source -ne 'local-text' -or -not $text.volumes[0].read_only -or
                    -not $config.networks.inference.internal -or
                    ($text.networks.PSObject.Properties.Name -join ',') -ne 'inference') {
                    throw 'Unerwartete Einstellungen fuer das lokale Modell.'
                }
                Write-Output 'Qwen3 4B wird geprueft. Beim ersten Start werden das Ollama-Image und ca. 2,5 GB Modell geladen.'
                docker compose @project --profile download run --rm --no-deps -T -e FETCH_QWEN=1 text-download
                if ($LASTEXITCODE -ne 0) { throw 'Modell fehlt oder passt nicht zur Pruefsumme. Die Vorschau kann ohne -MitTextmodell starten.' }
            }
            docker compose @project up -d --wait --wait-timeout 180 --build
            if ($LASTEXITCODE -ne 0) { throw 'Die Vorschau konnte nicht gestartet werden.' }
            Write-Output 'Chatbob-Vorschau ist bereit. http://localhost:8188/vorschau/'
            Write-Output 'Einrichtungscode einmalig mit .\Vorschau-Chatbob.ps1 -Aktion Code anzeigen.'
            if ($MitBrowser -or $renderer) {
                Write-Output 'Entdecken > Browser > Erlaubte Ziele verwalten. Interaktive Anmeldung nur fuer vertraute Ziele freigeben.'
            }
            if ($MitTextmodell -or $running) {
                Write-Output 'Verwaltung > Verbindungen > Lokales Textmodell: Ziel bestaetigen und Modellliste pruefen.'
                Write-Output 'Hilfe zum CPU-Betrieb und zur Freigabe: docs/LOKALES-MODELL.md'
            }
            if ($MitWhisper -or $speech) {
                Write-Output 'Verwaltung > Verbindungen > Lokale Sprache mit Whisper. Bestehende Dienste werden nicht ersetzt.'
            }
        }
        'Stopp' { docker compose @project stop }
        'Status' { docker compose @project ps -a }
        'Code' { docker compose @project exec -T app python -m server.maintenance setup-code }
    }
    if ($LASTEXITCODE -ne 0) { throw "Vorschau-Aktion $Aktion fehlgeschlagen." }
}
finally {
    Pop-Location
}
