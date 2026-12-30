FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76
LABEL org.opencontainers.image.title="Chatbob Office" \
      org.opencontainers.image.description="Network-isolated document and media worker for Chatbob" \
      org.opencontainers.image.source="https://github.com/gottschalkfelix4-source/chatbob"
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ffmpeg libreoffice-writer libreoffice-impress libreoffice-calc fonts-liberation2 fonts-crosextra-carlito fonts-dejavu-core tesseract-ocr tesseract-ocr-deu tesseract-ocr-eng && rm -rf /var/lib/apt/lists/*
RUN useradd -u 10001 -m worker && install -d -o 10001 -g 10001 -m 0700 /bridge
COPY deploy/office_worker.py /worker.py
ENV HOME=/tmp
USER 10001:10001
HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 \
  CMD ["python","-I","-c","import socket; s=socket.socket(socket.AF_UNIX); s.settimeout(3); s.connect('/bridge/office.sock'); s.sendall(b'PING\\n'); assert s.makefile('rb').readline(5)==b'PONG\\n'"]
ENTRYPOINT ["python","-I","/worker.py"]
ARG CHATBOB_REVISION=local
LABEL org.opencontainers.image.version="0.9.0" org.opencontainers.image.revision="$CHATBOB_REVISION"
