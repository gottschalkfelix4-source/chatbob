#!/bin/bash
set -euo pipefail
umask 077
cd /tmp
[[ -f /.dockerenv && "$EUID" == 10001 && "$(ls /sys/class/net)" == lo && "$HOME" == /tmp/user && "$XDG_RUNTIME_DIR" == /tmp/xdg ]]
if [[ "$#" == 0 ]]; then
    mkdir -m 700 "$HOME" "$XDG_RUNTIME_DIR" /tmp/firefox
    exec dbus-run-session -- xvfb-run -a -s '-screen 0 1440x900x24 -nolisten tcp' bash /proof/run.sh inside
fi
[[ "$1" == inside && -n "$DISPLAY" ]]
/usr/bin/python3 -c 'from gi.repository import Gio; Gio.Settings.new("org.gnome.desktop.interface").set_boolean("toolkit-accessibility",True); Gio.Settings.sync()'
export GTK_MODULES=gail:atk-bridge
export MOZ_ENABLE_WAYLAND=0
export ACCESSIBILITY_ENABLED=1
export NO_AT_BRIDGE=0
cat >/tmp/firefox/user.js <<'EOF'
user_pref("accessibility.force_disabled", -1);
user_pref("accessibility.blockautorefresh", true);
user_pref("browser.showQuitWarning", false);
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("browser.startup.firstrunSkipsHomepage", true);
user_pref("browser.aboutwelcome.enabled", false);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.disableResetPrompt", true);
user_pref("browser.tabs.warnOnClose", false);
user_pref("browser.newtabpage.enabled", false);
user_pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true);
user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);
user_pref("app.normandy.enabled", false);
user_pref("signon.rememberSignons", false);
user_pref("browser.translations.automaticallyPopup", false);
user_pref("browser.translations.enable", false);
user_pref("intl.accept_languages", "de-DE,de");
EOF
mkdir -p "$HOME/.config/speech-dispatcher"
printf 'pcm.!default { type null }\n' > "$HOME/.asoundrc"
printf 'AudioOutputMethod "alsa"\nAddModule "espeak-ng" "sd_espeak-ng" "espeak-ng.conf"\nDefaultModule espeak-ng\n' > "$HOME/.config/speech-dispatcher/speechd.conf"
openbox > /tmp/wm.log 2>&1 &
sleep .4
orca --debug-file=/tmp/orca-debug --enable=speech --disable=braille >/tmp/reader.log 2>&1 &
reader=$!
sleep 2
kill -0 "$reader" || exit 3
firefox-esr --no-remote --profile /tmp/firefox "http://127.0.0.1:8177/" > /tmp/firefox.log 2>&1 &
browser=$!
trap 'kill "$browser" "$reader" >/dev/null 2>&1 || :' EXIT
# No audio device is mounted. The Orca log stays on tmpfs.
/usr/bin/python3 -u /proof/verify.py
