# syntax=docker/dockerfile:1
FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS web
WORKDIR /build
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-fund --no-audit
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY web ./web
RUN npm run build

FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS python
WORKDIR /app
COPY --from=ghcr.io/astral-sh/uv:0.13.5@sha256:32a7bb39b496babbd997b0a39a4d66c126bdaf5661b302bf6f06abda8deca6ff /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev --no-install-project

FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS runtime
LABEL org.opencontainers.image.title="Chatbob" \
      org.opencontainers.image.description="Self-hosted AI workspace" \
      org.opencontainers.image.source="https://github.com/gottschalkfelix4-source/chatbob"
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONUTF8=1 PATH="/app/.venv/bin:$PATH" \
    CHATBOB_DATA=/data/main HOME=/tmp LANG=C.UTF-8
RUN groupadd -g 10001 chatbob && useradd --no-create-home --uid 10001 --gid 10001 --shell /usr/sbin/nologin chatbob \
    && install -d -o chatbob -g chatbob -m 0700 /data /bridge /backups /code-bridge /browser-bridge
COPY --from=python /app/.venv /app/.venv
COPY --from=web /build/dist /app/dist
COPY server ./server
USER 10001:10001
EXPOSE 8177
HEALTHCHECK --interval=20s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python","-c","import json,os,urllib.request; p=os.getenv('CHATBOB_PREFIX','').rstrip('/'); assert json.load(urllib.request.urlopen('http://127.0.0.1:8177'+p+'/api/ping',timeout=4))['ok']"]
CMD ["python","-m","uvicorn","server.main:app","--host","0.0.0.0","--port","8177","--workers","1","--no-access-log","--no-server-header","--no-proxy-headers"]
ARG CHATBOB_REVISION=local
LABEL org.opencontainers.image.version="0.9.0" org.opencontainers.image.revision="$CHATBOB_REVISION"
