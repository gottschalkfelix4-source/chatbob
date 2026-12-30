"""Disposable delivery lab with loopback SMTP and a synthetic Web Push subscriber."""

import json
import os
import smtplib
import ssl
import threading
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from queue import Empty, Queue

import http_ece
import httpx
import jwt
import uvicorn
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from fastapi.testclient import TestClient

from server import network, task_delivery
from server.auth import User
from server.db import check, setup_code
from server.main import app

BASE = "https://push.example"
USER = "channels@example.test"
PASSWORD = "Synthetic channels 445!"
SENDER = "alerts@example.test"
MAIL_KEY = os.urandom(24).hex()
DEVICE_KEY = ec.generate_private_key(ec.SECP256R1())
AUTH = os.urandom(16)
NOTICES = Queue()
SEEN = set()
FIXTURE = "/api/local-channel-fixture"


def issue():
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "push.example")])
    now = datetime.now(UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=1))
        .not_valid_after(now + timedelta(days=1))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName("push.example")]), False)
        .sign(key, hashes.SHA256())
        .public_bytes(serialization.Encoding.PEM)
    )
    path = Path("/tmp/lab-push.pem")
    path.write_bytes(
        cert
        + key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        )
    )
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(str(path))
    path.unlink()
    return tls, cert.decode()


class Gateway(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path == "/emails":
            assert self.headers["Authorization"] == "Bearer " + MAIL_KEY
            job = self.headers["Idempotency-Key"]
            assert job and job not in SEEN
            SEEN.add(job)
            mail = json.loads(body)
            assert mail["to"] == [USER] and mail["from"] == SENDER and "Privater Inhalt" not in mail["text"]
            msg = EmailMessage()
            msg["To"], msg["From"], msg["Subject"] = USER, SENDER, mail["subject"]
            msg.set_content(mail["text"])
            with smtplib.SMTP("127.0.0.1", 1025, timeout=4) as smtp:
                assert not smtp.send_message(msg)
            self.send_response(201)
            self.end_headers()
            self.wfile.write(json.dumps({"id": "fixture-" + job}).encode())
        elif self.path == "/push":
            # Use standard subscriber libraries with the disposable endpoint's own keys.
            assert self.headers["Content-Encoding"] == "aes128gcm" and self.headers["TTL"] == "300"
            auth = self.headers["Authorization"]
            assert auth.startswith("vapid t=")
            signature, public = auth.removeprefix("vapid t=").split(", k=")
            assert public == self.server.published
            verification = ec.EllipticCurvePublicKey.from_encoded_point(
                ec.SECP256R1(), task_delivery.decoded(public, 65)
            )
            claims = jwt.decode(signature, verification, algorithms=["ES256"], audience=BASE)
            assert claims["sub"] == "mailto:" + SENDER
            payload = json.loads(
                http_ece.decrypt(body, private_key=DEVICE_KEY, auth_secret=AUTH, version="aes128gcm")
            )
            assert set(payload) == {"id", "purpose", "proof"}
            NOTICES.put(payload)
            self.send_response(201)
            self.end_headers()
        else:
            self.send_error(404)


def fixture():
    tls, cert = issue()
    secure = ThreadingHTTPServer(("127.0.0.1", 443), Gateway)
    secure.socket = tls.wrap_socket(secure.socket, server_side=True)
    mail = ThreadingHTTPServer(("127.0.0.1", 18166), Gateway)
    for service in (mail, secure):
        threading.Thread(target=service.serve_forever, daemon=True).start()
    task_delivery.PUSH_HOSTS = ("push.example",)
    prepare = task_delivery.push_message

    def packet(*args):
        result = prepare(*args)
        result[0]["ca"] = cert
        return result

    task_delivery.push_message = packet
    resolve = network.resolve

    async def local(url, internal=False):
        if url == BASE + "/push" and not internal:
            return ["127.0.0.1"]
        assert internal and url == "http://127.0.0.1:18166/emails"
        return await resolve(url, internal)

    network.resolve = local

    def ok(response):
        if not response.is_success:
            raise RuntimeError(
                f"Could not initialize {response.request.url.path} HTTP {response.status_code}"
            )
        return response.json()

    with TestClient(app, headers={"X-Chatbob": "1"}) as c:
        ok(
            c.post(
                "/api/setup",
                json={
                    "email": USER,
                    "password": PASSWORD,
                    "name": "Beispiel",
                    "code": setup_code(),
                    "registration": "closed",
                },
            )
        )
        ok(c.patch("/api/admin/settings", json={"allowInternal": True}))
        conn = ok(
            c.put(
                "/api/connections/new",
                json={
                    "name": "Testpostfach",
                    "url": "http://127.0.0.1:18166/emails",
                    "protocol": "chat",
                    "internal": True,
                    "forwarding": False,
                    "approved": True,
                    "key": MAIL_KEY,
                },
            )
        )
        ok(
            c.put(
                "/api/task-channels/config",
                json={
                    "email": conn["id"],
                    "emailRev": 1,
                    "sender": SENDER,
                    "emailPrice": 0,
                    "push": True,
                    "contact": SENDER,
                    "pushPrice": 0,
                },
            )
        )
        secure.published = ok(c.get("/api/task-channels"))["publicKey"]

    # Test routes exist only in this process, before Starlette's static catch-all.
    @app.get(FIXTURE + "/device")
    def device(p: User):
        check(p.account["email"] == USER)
        public = DEVICE_KEY.public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
        )
        return {
            "endpoint": BASE + "/push",
            "keys": {"p256dh": task_delivery.encoded(public), "auth": task_delivery.encoded(AUTH)},
        }

    @app.post(FIXTURE + "/next")
    def next_push(p: User):
        check(p.account["email"] == USER)
        try:
            return NOTICES.get(timeout=1)
        except Empty:
            return None

    @app.get(FIXTURE + "/inbox")
    def inbox(p: User):
        check(p.account["email"] == USER)
        with httpx.Client(
            base_url="http://127.0.0.1:8025/api/v1/", trust_env=False, timeout=4
        ) as inbox_client:
            messages = ok(inbox_client.get("messages"))["messages"]
            assert len(messages) <= 2
            result = []
            for row in messages:
                item = ok(inbox_client.get("message/" + row["ID"]))
                assert item["To"][0]["Address"] == USER and item["From"]["Address"] == SENDER
                result.append(item["Text"])
            return result

    app.router.routes[:] = app.router.routes[-3:] + app.router.routes[:-3]


if __name__ == "__main__":
    if (
        not __debug__
        or os.getenv("CHATBOB_DATA") != "/tmp/notification-test"
        or os.geteuid() != 10001
        or Path("/tmp/notification-test").exists()
    ):
        raise RuntimeError("Empty test container required")
    fixture()
    uvicorn.run(app, host="0.0.0.0", port=8177, access_log=False, proxy_headers=False)
