#!/usr/bin/env bash
# Optional DockerMan template and isolated renderer check. No running Chatbob service is changed.
fail() {
    printf 'Chatbob Browser: %s\n' "$*" >&2
    exit 1
}

verify_file() {
    local actual
    actual=$(sha256sum -- "$1")
    [[ "${actual%% *}" == "$2" ]] || fail "Falsche Prüfsumme für ${1##*/}."
}

add_file() {
    local source=$1 target=$2
    [[ ! -L "$target" ]] || fail "Umleitung am Ziel."
    if [[ -e "$target" ]]; then
        [[ -f "$target" ]] && cmp -s -- "$source" "$target" ||
            fail "$target ist bereits belegt. Bestehende Datei bleibt erhalten."
        return
    fi
    (set -C; cat -- "$source" > "$target") || fail "Konnte $target nicht neu anlegen."
}

prepare_browser() {
    set -euo pipefail
    umask 077
    local version=0.9.1 base=/boot/config/plugins/dockerMan
    local image="ghcr.io/gottschalkfelix4-source/chatbob:browser-$version"
    local release="https://github.com/gottschalkfelix4-source/chatbob/releases/download/v$version"
    local templates="$base/templates-user" profile="$base/chatbob/browser-seccomp-$version.json"
    local source item
    [[ $# == 0 || ( $# == 1 && $1 == --offline ) ]] || fail "Aufruf mit optionalem --offline."
    [[ "$EUID" == 0 && -d "$base" && "$(readlink -f -- "$base")" == "$base" ]] ||
        fail "Im lokalen Unraid-Terminal als root ausführen. DockerMan fehlt oder ist umgeleitet."
    [[ -z "${DOCKER_HOST:-}" && "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" == unix:///var/run/docker.sock ]] ||
        fail "Nur mit dem lokalen Docker-Dienst ausführen."
    [[ "$(docker info --format '{{.OSType}}/{{.Architecture}}')" == linux/x86_64 ]] ||
        fail "Linux auf x86-64 erforderlich."
    [[ ! -L "$templates" && ! -L "$base/chatbob" ]] || fail "Umgeleiteter Zielordner."
    stage=$(mktemp -d)
    trap 'rm -f -- "$stage/browser-seccomp.json" "$stage/chatbob-browser.xml"; rmdir -- "$stage"' EXIT
    for item in browser-seccomp.json chatbob-browser.xml; do
        if [[ $# == 1 ]]; then
            source=$(dirname -- "$0")
            [[ -f "$source/$item" && ! -L "$source/$item" ]] || fail "Offline-Datei $item fehlt."
            cp -- "$source/$item" "$stage/$item"
        else
            curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
                --retry 2 --connect-timeout 15 --max-time 120 --max-filesize 65536 \
                --output "$stage/$item" "$release/$item"
        fi
    done
    verify_file "$stage/browser-seccomp.json" 8e8c97cbda193f6390fa2d37f97e9df19c5c3fd946c4e468a169b61af788d2db
    verify_file "$stage/chatbob-browser.xml" 271f90a3cac766d6b66bb4ec8a5824825eacb57ccc5ceebb41b893962859d0cf
    if [[ $# == 0 ]]; then
        docker pull --platform linux/amd64 "$image"
    fi
    [[ "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")" == linux/amd64 ]] ||
        fail "Image $image für linux/amd64 fehlt."
    docker run --pull=never --rm --init --network=none --user=10001:10001 --read-only \
        --cap-drop=ALL --security-opt=no-new-privileges:true --security-opt="seccomp=$stage/browser-seccomp.json" \
        --memory=2g --cpus=2 --pids-limit=256 --shm-size=256m --no-healthcheck \
        --tmpfs=/tmp:rw,noexec,nosuid,nodev,size=384m,mode=1777 "$image" check ||
        fail "Isolation oder Chromium-Sandbox nicht verfügbar. Browser bleibt deaktiviert."
    mkdir -p -- "$base/chatbob" "$templates"
    add_file "$stage/browser-seccomp.json" "$profile"
    add_file "$stage/chatbob-browser.xml" "$templates/my-chatbob-browser.xml"
    printf '%s\n' 'Browser geprüft. Unter Docker > Container hinzufügen die Vorlage chatbob-browser auswählen.' \
        'Bei chatbob die zusätzlichen Parameter um --volume=chatbob-browser-socket:/browser-bridge:ro ergänzen.' \
        'HTTPS oder lokalen Zugriff einrichten. Weitere Schritte in docs/UNRAID.md.'
}

prepare_browser "$@"
