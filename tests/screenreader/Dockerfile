FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    orca python3-pyatspi firefox-esr at-spi2-core dbus-x11 libatk-adaptor xvfb xauth xdotool openbox \
    speech-dispatcher speech-dispatcher-espeak-ng gsettings-desktop-schemas fonts-liberation2 fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid=10001 --no-create-home --shell=/usr/sbin/nologin reader
ENV HOME=/tmp/user LANG=C.UTF-8 GDK_BACKEND=x11 XDG_RUNTIME_DIR=/tmp/xdg GSETTINGS_BACKEND=keyfile
USER 10001:10001
WORKDIR /tmp
COPY run.sh verify.py /proof/
ENTRYPOINT ["bash","/proof/run.sh"]
