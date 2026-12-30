#!/bin/sh
set -eu
cd /models
umask 022
model='qwen3:4b-instruct-2507-q4_K_M'
manifest='manifests/registry.ollama.ai/library/qwen3/4b-instruct-2507-q4_K_M'

# The pinned server stores the original upstream manifest as a blob and
# serializes its own manifest with that blob added to the layer list.
verify_model() {
    printf '%s  %s\n' 6214d088d3846e16c9fe00adcbabdbfddc61ce4a70daacc46cb2310c38603054 "$manifest" |
        sha256sum --check --quiet -
    for digest in \
        b72accf9724e93698c57cbd3b1af2d3341b3d05ec2089d86d273d97964853cd2 \
        85e4a5b7b8ef0e48af0e8658f5aaab9c2324c76c1641493f4d1e25fce54b18b9 \
        eade0a07cac7712787bbce23d12f9306adb4781d873d1df6e16f7840fa37afec \
        d18a5cc71b84bc4af394a31116bd3932b42241de70c77d2b76d69a314ec8aa12 \
        0914c7781e001948488d937994217538375b4fd8c1466c5e7a625221abd3ea7a \
        0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0
    do
        printf '%s  blobs/sha256-%s\n' "$digest" "$digest"
    done | sha256sum --check --quiet -
}

case "$1" in
    download)
        # Only an explicit setup command may contact the model registry.
        test "${FETCH_QWEN:-0}" = 1 || exit 2
        if [ ! -e "$manifest" ]; then
            ollama serve &
            pid=$!
            trap 'kill "$pid" 2>/dev/null || true' EXIT
            i=0
            until ollama list >/dev/null 2>&1; do
                i=$((i + 1))
                if [ "$i" -gt 30 ]; then exit 1; fi
                sleep 1
            done
            ollama pull "$model"
        fi
        verify_model
        ;;
    serve)
        verify_model
        exec ollama serve
        ;;
    *) exit 2 ;;
esac
