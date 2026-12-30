# syntax=docker/dockerfile:1
FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS deps
WORKDIR /build
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-fund --no-audit --ignore-scripts

FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS engine
LABEL org.opencontainers.image.title="Chatbob Browser" \
      org.opencontainers.image.description="Network-isolated interactive browser for Chatbob" \
      org.opencontainers.image.source="https://github.com/gottschalkfelix4-source/chatbob"
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    chromium-headless-shell fonts-liberation2 fonts-dejavu-core fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin browser \
    && install -d -o 10001 -g 10001 -m 0700 /browser-bridge
WORKDIR /browser
COPY --from=deps /build/node_modules/playwright-core ./node_modules/playwright-core
ENV HOME=/tmp LANG=C.UTF-8
USER 10001:10001

FROM engine AS runtime
COPY deploy/browser_engine.mjs deploy/browser_network.mjs deploy/browser_worker.mjs ./
HEALTHCHECK --interval=20s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node","browser_worker.mjs","health"]
ENTRYPOINT ["node","browser_worker.mjs"]
ARG CHATBOB_REVISION=local
LABEL org.opencontainers.image.version="0.9.1" org.opencontainers.image.revision="$CHATBOB_REVISION"
