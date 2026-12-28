# Shared by the Windows launchers. Never operate on a remote Docker context.
$ErrorActionPreference = 'Stop'
if (-not (Get-Command docker -CommandType Application -ErrorAction SilentlyContinue)) {
    throw 'Docker Desktop mit Linux-Containern installieren und starten.'
}
$endpoint = if ($env:DOCKER_HOST -and -not $env:DOCKER_CONTEXT) { $env:DOCKER_HOST } else {
    docker context inspect --format '{{.Endpoints.docker.Host}}'
}
if ($endpoint -notmatch '^(npipe:////\./pipe/|unix:///)') {
    throw 'Bitte einen lokalen Docker-Kontext verwenden. Die Skripte steuern keinen entfernten Host.'
}
$os = docker info --format '{{.OSType}}'
if ($LASTEXITCODE -ne 0 -or $os -ne 'linux') {
    throw 'Docker Desktop starten und auf Linux-Container umschalten.'
}
docker compose version | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Docker Compose v2 oder neuer wird gebraucht.' }
