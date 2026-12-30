# Compose provides the matching voice service as the named voice_base build context.
# Only this opt-in build downloads the compiler and multilingual model.
FROM python:3.12-slim-trixie AS weights
ADD --checksum=sha256:ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin /opt/whisper.bin
ADD --checksum=sha256:b5d65a59060e68c4ff940e1eddfa6f94b2d68fdf58ed7f4dd57721c997e35e9d https://raw.githubusercontent.com/openai/whisper/6e3be77e1a105e59086e3e21ff5f609fd6fa89a5/LICENSE /opt/whisper.LICENSE

FROM python:3.12-slim-trixie AS compile
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    g++ cmake make
# whisper.cpp v1.9.6
ADD --checksum=sha256:4d46e659151f31535b3947e322a58b0c604d3cbe93dfb284294e989a19d25ad7 https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/96ec4d9823e9d0211944172da35f9f29134af990 /tmp/whisper.tar.gz
WORKDIR /src
RUN --network=none tar -xzf /tmp/whisper.tar.gz --strip-components=1 && \
    cmake -B build -DGGML_NATIVE=OFF -DGGML_CCACHE=OFF -DBUILD_SHARED_LIBS=OFF \
       -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DCMAKE_BUILD_TYPE=Release && \
    cmake --build build --config Release -j 3 --target whisper-cli

FROM voice_base
COPY --from=weights --chmod=0444 /opt/whisper.bin /models/whisper.bin
COPY --from=weights --chmod=0444 /opt/whisper.LICENSE /usr/local/share/doc/whisper/LICENSE
COPY --from=compile /src/build/bin/whisper-cli /usr/local/bin/whisper-cli
COPY --from=compile /src/LICENSE /usr/local/share/doc/whisper.cpp/LICENSE
COPY whisper_local.py .
ENV CHATBOB_WHISPER=1
