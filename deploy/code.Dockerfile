# syntax=docker/dockerfile:1
FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS builder
ARG TARGETARCH
WORKDIR /runtime
COPY deploy/code_build.py /build.py
RUN python -I /build.py "$TARGETARCH"
ADD --checksum=sha256:96f73f9d2a16c21a36b418f06073be26e7d6d5e7c1bc99756b21a4f2c74ef171 https://raw.githubusercontent.com/quickjs-ng/quickjs/v0.19.0/LICENSE /runtime/LICENSE.quickjs
RUN chmod 644 /runtime/LICENSE.quickjs
RUN /runtime/wasmtime compile -W fuel=1 -W epoch-interruption -o python.cwasm python.wasm && \
    /runtime/wasmtime compile -W fuel=1 -W epoch-interruption -o qjs.cwasm qjs.wasm && \
    rm python.wasm qjs.wasm

FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76
RUN install -d -o 10001 -g 10001 -m 0700 /code-bridge
COPY --from=builder /runtime /runtime
COPY deploy/code_worker.py /worker.py
ENV HOME=/tmp
USER 10001:10001
ENTRYPOINT ["python","-I","/worker.py"]
