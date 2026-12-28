FROM python:3.12-slim-trixie AS models
COPY fetch_models.py /models.py
RUN python -I /models.py

FROM python:3.12-slim-trixie
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    espeak-ng libgomp1 && rm -rf /var/lib/apt/lists/* && useradd --uid 10003 --no-create-home chatbob-voice
WORKDIR /service
COPY requirements.txt .
RUN pip install --no-cache-dir --require-hashes -r requirements.txt
COPY --from=models /models /models
COPY speech.py .
USER 10003
ENV HOME=/tmp PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
EXPOSE 8189
CMD ["python", "-m", "uvicorn", "speech:app", "--host", "0.0.0.0", "--port", "8189", "--no-access-log", "--no-server-header", "--no-proxy-headers", "--limit-concurrency", "6"]
