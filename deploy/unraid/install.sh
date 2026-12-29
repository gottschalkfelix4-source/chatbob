#!/usr/bin/env bash
# Chatbob 0.8.0, first installation only. No shell code from release assets is evaluated.
# Keep the sole invocation on the very last line, including when distributed via curl.

fail() {
    printf 'Chatbob: %s\n' "$*" >&2
    exit 1
}

check_path() {
    local path=$1
    [[ "$path" =~ ^/[a-zA-Z0-9._/-]+$ && "$path" != */ && "$path" != *//* ]] ||
        fail "Absoluten Pfad ohne Leer- und Sonderzeichen angeben."
    [[ -d "${path%/*}" && ! -L "$path" && "$(readlink -f -- "$path")" == "$path" ]] ||
        fail "Elternverzeichnis fehlt oder der Pfad enthält eine Umleitung: $path"
}

private_ipv4() {
    local addr=$1 a b c d octet
    [[ "$addr" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || return 1
    IFS=. read -r a b c d <<< "$addr"
    for octet in "$a" "$b" "$c" "$d"; do
        [[ "$octet" == 0 || "$octet" != 0* ]] && (( 10#$octet < 256 )) || return 1
    done
    (( a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168) ))
}

choose_bind() {
    local nic addr detected="" answer=""
    bind=${CHATBOB_BIND:-127.0.0.1}
    if [[ -z ${CHATBOB_BIND:-} && $interactive == 1 ]]; then
        if command -v ip >/dev/null; then
            while read -r nic addr; do
                case "$nic" in docker*|veth*|br-*|virbr*|tun*|wg*|tailscale*) continue ;; esac
                if private_ipv4 "$addr"; then
                    detected=$addr
                    [[ "$nic" == br0 ]] && break
                fi
            done < <(ip -o -4 addr show scope global 2>/dev/null | awk '{sub(/\/.*/, "", $4); print $2, $4}')
        fi
        printf '%s\n' 'Webzugriff wählen. HTTP im LAN ist unverschlüsselt.' \
            '  1  Nur auf dem Server, für lokalen TLS-Proxy oder SSH-Tunnel (Standard)' >&3
        if [[ -n "$detected" ]]; then
            printf '  2  Vertrauenswürdiges LAN über %s\n' "$detected" >&3
        fi
        printf 'Auswahl oder private IPv4-Adresse [1]: ' >&3
        read -r answer <&3 || fail "Auswahl abgebrochen."
        case "$answer" in
            ""|1) ;;
            2) bind=$detected ;;
            *) bind=$answer ;;
        esac
    fi
    [[ "$bind" == 127.0.0.1 ]] || private_ipv4 "$bind" ||
        fail "Nur 127.0.0.1 oder eine private IPv4-Adresse ist zulässig."
    origin="http://$bind:$port"
}

download() {
    curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
        --retry 2 --connect-timeout 15 --max-time 1800 --output "$2" "$1"
    [[ -s "$2" ]] || fail "Leerer Download."
}

verify_file() {
    local file=$1 expected=$2 actual
    [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || fail "Ungültige SHA-256-Angabe."
    actual=$(sha256sum -- "$file")
    [[ "${actual%% *}" == "$expected" ]] || fail "Prüfsumme falsch für ${file##*/}."
}

get_image() {
    local name=$1 image="ghcr.io/$owner/$1:$version" asset="$1-amd64.tar.gz" expected
    printf 'Lade %s\n' "$image"
    if ! docker pull --platform linux/amd64 "$image" >/dev/null 2>&1; then
        printf 'Registry nicht erreichbar. Prüfe GitHub-Release %s.\n' "$tag"
        if [[ ! -s "$stage/SHA256SUMS" ]]; then
            download "$release/SHA256SUMS" "$stage/SHA256SUMS"
        fi
        expected=$(awk -v wanted="$asset" '
          NF == 2 { sub(/^\*/, "", $2); sub(/^\.\//, "", $2); sub(/\r$/, "", $2) }
          NF == 2 && $2 == wanted { print $1 }
        ' "$stage/SHA256SUMS")
        [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || fail "Eindeutige Prüfsumme für $asset fehlt."
        download "$release/$asset" "$stage/$asset"
        verify_file "$stage/$asset" "$expected"
        docker load --input "$stage/$asset" >/dev/null
        rm -f -- "$stage/$asset"
    fi
    [[ "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")" == linux/amd64 ]] ||
        fail "Image $name mit Tag $version für linux/amd64 fehlt."
}

wait_healthy() {
    local id=$1 name=$2 state attempt
    for ((attempt=0; attempt<55; attempt++)); do
        state=$(docker inspect --type container --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id")
        case "$state" in
            healthy) printf '%s ist bereit.\n' "$name"; return ;;
            starting) sleep 2 ;;
            *) fail "$name meldet keinen erfolgreichen Healthcheck." ;;
        esac
    done
    fail "Zeitlimit für $name erreicht."
}

# Docker creates these containers only after both XML files passed their pinned checksums.
# Split the fixed, whitespace-separated switches as arguments, never as shell expressions.
extra_params() {
    local line
    line=$(sed -n 's|^  <ExtraParams>\(.*\)</ExtraParams>$|\1|p' "$1")
    [[ -n "$line" ]] || fail "Docker-Parameter fehlen."
    read -r -a extra <<< "$line"
}

own_volume() {
    [[ "$(docker volume inspect --format '{{index .Labels "io.chatbob.install"}}' "$volume" 2>/dev/null)" == "$nonce" ]]
}

finish_install() {
    local status=$1 file
    trap - EXIT INT TERM HUP
    set +e
    if (( ! committed )); then
        printf 'Installation abgebrochen. Bereits gespeicherte Anwendungsdaten bleiben erhalten.\n' >&2
        if [[ "$app_id" =~ ^[a-f0-9]{64}$ ]]; then docker rm -f "$app_id" >/dev/null; fi
        if [[ "$office_id" =~ ^[a-f0-9]{64}$ ]]; then docker rm -f "$office_id" >/dev/null; fi
        if [[ -n "$nonce" ]] && own_volume; then docker volume rm "$volume" >/dev/null; fi
        for file in "${written[@]}"; do
            if cmp -s -- "$stage/$file" "$templates/$file"; then rm -f -- "$templates/$file"; fi
        done
        rmdir -- "$appdata/data" "$appdata/backups" 2>/dev/null
        if (( made_templates )); then rmdir -- "$templates" 2>/dev/null; fi
    fi
    if [[ -n "$stage" && "$stage" == "$appdata"/.install.* && -d "$stage" && ! -L "$stage" ]]; then
        for file in chatbob.xml chatbob-office.xml my-chatbob.xml my-chatbob-office.xml \
            SHA256SUMS chatbob-amd64.tar.gz chatbob-office-amd64.tar.gz; do
            rm -f -- "$stage/$file"
        done
        rmdir -- "$stage"
    fi
    if (( ! committed )); then rmdir -- "$appdata" 2>/dev/null; fi
    exit "$status"
}

install_chatbob() {
    set +x
    set -Eeuo pipefail
    umask 077
    local command host name file answer
    local -a extra
    version=0.8.0
    tag="v$version"
    owner=gottschalkfelix4-source
    raw="https://raw.githubusercontent.com/$owner/chatbob/$tag"
    release="https://github.com/$owner/chatbob/releases/download/$tag"
    volume=chatbob-office-socket
    appdata=${CHATBOB_APPDATA:-/mnt/user/appdata/chatbob}
    templates=${CHATBOB_TEMPLATES:-/boot/config/plugins/dockerMan/templates-user}
    port=${CHATBOB_PORT:-8177}
    stage="" nonce="" app_id="" office_id="" committed=0 made_templates=0 interactive=0
    written=()
    (( $# == 0 )) || fail "Konfiguration über Umgebungsvariablen, siehe docs/UNRAID.md."
    (( EUID == 0 )) || fail "Im lokalen Unraid-Terminal als root ausführen."
    if [[ ! -f /etc/unraid-version ]]; then
        [[ -n ${CHATBOB_APPDATA:-} && -n ${CHATBOB_TEMPLATES:-} ]] ||
            fail "Unraid nicht erkannt. Abbruch vor Änderungen."
    fi
    for command in docker curl sha256sum awk sed cmp readlink stat mktemp mkdir chown chmod cat rm rmdir sleep; do
        command -v "$command" >/dev/null || fail "Benötigt wird $command."
    done
    check_path "$appdata"
    check_path "$templates"
    [[ "$appdata" != "$templates" && ! -e "$appdata" ]] ||
        fail "Ziel existiert. Vorhandene Installationen und Daten nicht überschreiben."
    [[ ! -e "$templates" || -d "$templates" ]] || fail "Ungültiges Vorlagenverzeichnis."
    [[ "$port" =~ ^[1-9][0-9]{3,4}$ ]] && (( port >= 1024 && port <= 65535 )) ||
        fail "Port zwischen 1024 und 65535 wählen."
    [[ -z ${DOCKER_HOST:-} || $DOCKER_HOST == unix:///var/run/docker.sock ]] ||
        fail "Nur der lokale Docker-Dienst ist erlaubt."
    host=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
    [[ "$host" == unix:///var/run/docker.sock ]] || fail "Nur der lokale Docker-Kontext ist erlaubt."
    case "$(docker info --format '{{.OSType}}/{{.Architecture}}')" in
        linux/x86_64|linux/amd64) ;;
        *) fail "Lokales Docker für Linux auf x86-64 erforderlich." ;;
    esac
    for name in chatbob chatbob-office; do
        [[ ! -e "$templates/my-$name.xml" && ! -L "$templates/my-$name.xml" ]] ||
            fail "Vorlage my-$name.xml bereits vorhanden."
        if docker container inspect "$name" >/dev/null 2>&1; then fail "Container $name bereits vorhanden."; fi
    done
    if docker volume inspect "$volume" >/dev/null 2>&1; then fail "Docker-Volume $volume bereits vorhanden."; fi
    if [[ -t 1 && -t 2 ]] && { exec 3<>/dev/tty; } 2>/dev/null; then interactive=1; fi
    choose_bind

    # Atomic exclusivity. Never adopt another installation's data or credentials.
    mkdir -m 0700 -- "$appdata"
    trap 'finish_install "$?"' EXIT
    trap 'exit 130' INT TERM HUP
    stage=$(mktemp -d "$appdata/.install.XXXXXXXX")
    download "$raw/deploy/unraid/chatbob.xml" "$stage/chatbob.xml"
    download "$raw/deploy/unraid/chatbob-office.xml" "$stage/chatbob-office.xml"
    verify_file "$stage/chatbob.xml" f2b7c3e71898b76b0c0f2b3405b03765fcccb5f9fb8b755a05579356688c1012
    verify_file "$stage/chatbob-office.xml" d1cacac814a4087b20508ceca8ab03c54c43591906535aadf86fc3e42a34b821
    sed -e "s|127\.0\.0\.1:8177|$bind:$port|g" \
        -e "s|/mnt/user/appdata/chatbob/data|$appdata/data|g" \
        "$stage/chatbob.xml" > "$stage/my-chatbob.xml"
    cat "$stage/chatbob-office.xml" > "$stage/my-chatbob-office.xml"
    get_image chatbob-office
    get_image chatbob
    mkdir -m 0700 -- "$appdata/data" "$appdata/backups"
    chown 10001:10001 -- "$appdata/data" "$appdata/backups"
    chmod 0700 -- "$appdata/data" "$appdata/backups"
    for file in data backups; do
        [[ "$(stat -c '%u:%g:%a' -- "$appdata/$file")" == 10001:10001:700 ]] ||
            fail "Dateisystem unterstützt die benötigten Eigentümer und Rechte nicht."
    done
    if [[ ! -d "$templates" ]]; then mkdir -- "$templates"; made_templates=1; fi
    for file in my-chatbob.xml my-chatbob-office.xml; do
        ( set -C; cat "$stage/$file" > "$templates/$file" )
        written+=("$file")
    done
    nonce=$(cat /proc/sys/kernel/random/uuid)
    [[ -n "$nonce" ]] || fail "Installationskennung fehlt."
    docker volume create --label "io.chatbob.install=$nonce" "$volume" >/dev/null
    own_volume || fail "Unbekanntes Volume. Nicht verwenden."
    extra_params "$stage/my-chatbob-office.xml"
    office_id=$(docker create --name chatbob-office --network none --pull=never \
        --label net.unraid.docker.managed=dockerman --label "net.unraid.docker.icon=$raw/public/bob.png" \
        "${extra[@]}" "ghcr.io/$owner/chatbob-office:$version")
    [[ "$office_id" =~ ^[a-f0-9]{64}$ ]] || fail "Office-Container konnte nicht angelegt werden."
    docker start "$office_id" >/dev/null
    wait_healthy "$office_id" chatbob-office
    extra_params "$stage/my-chatbob.xml"
    app_id=$(docker create --name chatbob --network bridge --pull=never \
        --label net.unraid.docker.managed=dockerman --label "net.unraid.docker.icon=$raw/public/bob.png" \
        --label "net.unraid.docker.webui=$origin/" --volume "$appdata/data:/data:rw" \
        -e CHATBOB_DATA=/data/main -e "CHATBOB_ORIGIN=$origin" -e CHATBOB_HTTPS=0 -e CHATBOB_PREFIX= \
        "${extra[@]}" "ghcr.io/$owner/chatbob:$version")
    [[ "$app_id" =~ ^[a-f0-9]{64}$ ]] || fail "Webcontainer konnte nicht angelegt werden."
    docker start "$app_id" >/dev/null
    wait_healthy "$app_id" chatbob
    committed=1
    printf '\nChatbob %s ist bereit. Adresse %s/\n' "$version" "$origin"
    if [[ "$bind" == 127.0.0.1 ]]; then
        printf 'Nur auf dem Server erreichbar. Für andere Geräte TLS-Proxy oder SSH-Tunnel verwenden.\n'
    else
        printf 'HTTP ist unverschlüsselt. Für Anmeldungen und Mikrofon einen HTTPS-Proxy einrichten.\n'
    fi
    if (( interactive )); then
        printf 'Einrichtungscode jetzt nur in diesem Terminal anzeigen? [j/N] ' >&3
        if read -r answer <&3 && [[ "$answer" =~ ^([jJyY]|[jJ]a|[yY]es)$ ]]; then
            docker exec "$app_id" python -m server.maintenance setup-code >&3 && return 0
        fi
    fi
    printf '%s\n' 'Einrichtungscode bei Bedarf im lokalen Terminal abrufen.' \
        'docker exec -it chatbob python -m server.maintenance setup-code'
}

install_chatbob "$@"
