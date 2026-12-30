"""OIDC with a synthetic TLS issuer on loopback. No external credentials or network targets."""

from __future__ import annotations

import base64
import hashlib
import json
import secrets
import ssl
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

import jwt
import pyotp
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from server import oidc
from server.auth import attempts
from server.db import db, digest, encode, now, seal, setup_code
from server.main import app

from .helpers import HEAD, PASS, ok
from .ops_smoke import test_certificate as install_test_certificate

ORIGIN = "https://chat.example.test"
MAIL = "lena@example.test"
ADMIN = "admin@example.test"


def browser():
    return TestClient(app, headers={**HEAD, "Origin": ORIGIN}, base_url=ORIGIN, follow_redirects=False)


def login(email=MAIL):
    b = browser()
    ok(b.post("/api/login", json={"email": email, "password": PASS}))
    return b


def s256(value):
    return base64.urlsafe_b64encode(hashlib.sha256(value.encode("ascii")).digest()).decode().rstrip("=")


class Issuer(HTTPServer):
    def __init__(self, path):
        super().__init__(("127.0.0.1", 0), Handler)
        cert = path / "tls"
        _, self.pin = install_test_certificate(cert)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert / "fullchain.pem", cert / "privkey.pem")
        self.socket = context.wrap_socket(self.socket, server_side=True)
        self.ca = (cert / "fullchain.pem").read_text()
        self.base = f"https://127.0.0.1:{self.server_port}/realm"
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.public = {
            **json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(self.key.public_key())),
            "kid": "test",
            "use": "sig",
            "alg": "RS256",
        }
        self.client = "chatbob"
        self.secret = secrets.token_urlsafe(24)
        self.calls = []
        self.codes = {}
        self.changes = {}
        self.extras = {}
        self.redirect = False
        self.signing_key = self.key
        self.kid = "test"
        self.on_token = None

    def request(self, b, link=False, otp=""):
        body = {"purpose": "link", "password": PASS, "otp": otp} if link else {}
        received = b.post("/api/oidc/start", json=body)
        authorization = ok(received)["url"]
        assert authorization.startswith(self.base + "/authorize?") and (
            not self.secret or self.secret not in authorization
        )
        assert (
            "httponly" in received.headers["set-cookie"].lower()
            and "samesite=lax" in received.headers["set-cookie"].lower()
        )
        args = {k: v[0] for k, v in parse_qs(urlsplit(authorization).query).items()}
        assert args["response_type"] == "code" and args["client_id"] == self.client
        assert args["redirect_uri"] == ORIGIN + "/oidc/callback"
        assert args["code_challenge_method"] == "S256"
        assert args["scope"] == "openid email" and len(args["state"]) >= 42 and len(args["nonce"]) >= 42
        code = secrets.token_urlsafe(24)
        self.codes[code] = args
        return "/oidc/callback?" + urlencode({"state": args["state"], "code": code, "iss": self.base})

    def config(self, **changes):
        return {
            "issuer": self.base,
            "internal": True,
            "clientId": self.client,
            "clientSecret": self.secret,
            "ips": ["127.0.0.1"],
            "approved": True,
            **changes,
        }

    def activate(self, admin):
        ok(admin.put("/api/admin/oidc", json=self.config()))
        response = admin.get("/api/admin/oidc")
        assert not self.secret or self.secret not in response.text
        assert ok(response)["enabled"]
        assert ok(admin.get("/api/boot"))["oidc"]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def reply(self, body):
        raw = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        srv = self.server
        srv.calls.append(("GET", self.path))
        assert not self.headers.get("Authorization")
        if self.path.startswith("/realm/authorize?") and getattr(srv, "browser_callback", None):
            params = {k: v[0] for k, v in parse_qs(urlsplit(self.path).query).items()}
            assert params["redirect_uri"] == srv.browser_callback
            assert params["code_challenge_method"] == "S256"
            assert params["client_id"] == srv.client
            assert not self.headers.get("Cookie")
            code = secrets.token_urlsafe(24)
            srv.codes[code] = params
            location = (
                srv.browser_callback
                + "?"
                + urlencode({"state": params["state"], "code": code, "iss": srv.base})
            )
            self.send_response(303)
            self.send_header("Location", location)
            self.end_headers()
        elif self.path == "/realm/.well-known/openid-configuration":
            self.reply(
                {
                    "issuer": srv.base,
                    "authorization_endpoint": srv.base + "/authorize",
                    "token_endpoint": srv.base + "/token",
                    "jwks_uri": srv.base + "/keys",
                    "response_types_supported": ["code"],
                    "id_token_signing_alg_values_supported": ["RS256"],
                    "authorization_response_iss_parameter_supported": True,
                    "code_challenge_methods_supported": ["S256"],
                    "token_endpoint_auth_methods_supported": ["client_secret_basic", "none"],
                    **srv.extras,
                }
            )
        elif self.path == "/realm/keys":
            self.reply({"keys": [srv.public]})
        else:
            self.send_error(404)

    def do_POST(self):
        srv = self.server
        srv.calls.append(("POST", self.path))
        assert self.path == "/realm/token"
        raw = self.rfile.read(int(self.headers["Content-Length"])).decode()
        args = {k: v[0] for k, v in parse_qs(raw).items()}
        auth = self.headers.get("Authorization")
        if srv.secret:
            assert auth == "Basic " + base64.b64encode((srv.client + ":" + srv.secret).encode()).decode()
        else:
            assert not auth and args["client_id"] == srv.client
        expected = srv.codes.pop(args["code"])
        assert (
            args["grant_type"] == "authorization_code" and args["redirect_uri"] == expected["redirect_uri"]
        )
        assert s256(args["code_verifier"]) == expected["code_challenge"]
        if srv.on_token:
            srv.on_token()
        if srv.redirect:
            self.send_response(302)
            self.send_header("Location", srv.base + "/forbidden")
            self.end_headers()
            return
        clock = int(time.time())
        payload = {
            "sub": "subject-01",
            "iss": srv.base,
            "iat": clock,
            "exp": clock + 180,
            "nonce": expected["nonce"],
            "email": MAIL,
            "email_verified": True,
            "aud": srv.client,
            **srv.changes,
        }
        identity = jwt.encode(payload, srv.signing_key, algorithm="RS256", headers={"kid": srv.kid})
        self.reply({"id_token": identity, "access_token": "synthetic"})


@pytest.fixture()
def lab(monkeypatch, tmp_path):
    attempts.clear()
    monkeypatch.setenv("CHATBOB_ORIGIN", ORIGIN)
    monkeypatch.setenv("CHATBOB_HTTPS", "1")
    admin = browser()
    ok(
        admin.post(
            "/api/setup", json={"email": ADMIN, "name": "Ada", "password": PASS, "code": setup_code()}
        )
    )
    uid = ok(admin.post("/api/admin/accounts", json={"email": MAIL, "name": "Lena", "password": PASS}))[
        "id"
    ]
    ok(admin.patch("/api/admin/settings", json={"allowInternal": True}))
    srv = Issuer(tmp_path)
    thread = threading.Thread(target=srv.serve_forever, args=(0.01,), daemon=True)
    thread.start()
    original = oidc.network_cfg
    # Trust only the ephemeral issuer cert, retaining the real DNS, TLS and redirect checks.
    monkeypatch.setattr(oidc, "network_cfg", lambda *args: {**original(*args), "ca": srv.ca})
    try:
        yield srv, admin, uid
    finally:
        srv.shutdown()
        srv.server_close()
        thread.join(timeout=3)
        attempts.clear()


def callback(b, location, allowed=True):
    reply = b.get(location, headers={"Sec-Fetch-Site": "cross-site"})
    assert reply.status_code == 303
    assert reply.headers["location"] == ("/#oidc" if allowed else "/#oidc-error")
    assert reply.headers["cache-control"] == "no-store" and not reply.text
    return reply


def link(srv, member):
    callback(member, srv.request(member, True))
    assert ok(member.get("/api/oidc/pending")) == {"link": True, "email": MAIL, "mfa": False}
    ok(member.post("/api/oidc/finish", json={"confirm": True}))


def test_external_identity_requires_explicit_password_link_and_valid_session(lab):
    srv, admin, uid = lab
    srv.activate(admin)
    outsider = browser()
    callback(outsider, srv.request(outsider), False)
    assert not ok(outsider.get("/api/boot"))["user"]
    member = login()
    assert member.get("/api/admin/oidc").status_code == 403
    assert member.post("/api/oidc/start", json={"purpose": "link", "password": "wrong"}).status_code == 403
    original = srv.request(member, True)
    callback(outsider, original, False)
    assert len(srv.codes) == 1
    callback(member, original)
    assert not ok(member.get("/api/oidc/identity"))["linked"]
    ok(member.post("/api/oidc/finish", json={"confirm": True}))
    assert ok(member.get("/api/oidc/identity"))["linked"]
    assert member.post("/api/oidc/finish", json={"confirm": True}).status_code == 403
    callback(member, original, False)
    ok(member.post("/api/logout"))
    callback(member, srv.request(member))
    assert ok(member.get("/api/oidc/pending")) == {"link": False, "email": MAIL, "mfa": False}
    assert not ok(member.get("/api/boot"))["user"]
    ok(member.post("/api/oidc/finish", json={"confirm": True}))
    assert ok(member.get("/api/boot"))["user"]["id"] == uid
    with db() as c:
        config = c.setting("oidc")
        assert srv.secret not in encode(config)
        assert srv.secret not in encode(c.all("SELECT * FROM vault"))
        assert "subject-01" not in c.one("SELECT identity FROM accounts WHERE id=?", uid)["identity"]
        assert srv.secret not in encode(c.all("SELECT * FROM audit"))
    revision = ok(admin.get("/api/admin/oidc"))["revision"]
    ok(admin.post("/api/admin/oidc/disable", json={"revision": revision, "confirm": True}))
    assert not ok(member.get("/api/boot"))["user"]
    assert not ok(admin.get("/api/boot"))["oidc"]
    local = login()
    assert not ok(local.get("/api/oidc/identity"))["linked"]
    with db() as c:
        assert not c.one("SELECT * FROM vault WHERE id=?", config["ref"])


def test_link_proof_cannot_outlive_a_password_rotation_during_exchange(lab, monkeypatch):
    srv, admin, _ = lab
    srv.activate(admin)
    member = login()
    exchange = oidc.exchange

    async def rotating(flow, code):
        response = await exchange(flow, code)
        # A concurrent local change may keep this very browser signed in.
        ok(member.post("/api/security/password", json={"password": "Replacement test password"}))
        return response

    monkeypatch.setattr(oidc, "exchange", rotating)
    callback(member, srv.request(member, True), False)
    assert not ok(member.get("/api/oidc/identity"))["linked"]
    assert member.post("/api/oidc/finish", json={"confirm": True}).status_code == 403


def test_block_and_reactivate_never_revives_pending_login_confirmation(lab):
    srv, admin, uid = lab
    srv.activate(admin)
    member = login()
    link(srv, member)
    ok(member.post("/api/logout"))
    callback(member, srv.request(member))
    ok(member.get("/api/oidc/pending"))
    with db() as c:
        row = c.one("SELECT * FROM tickets WHERE kind='oidc.finish'")
        assert MAIL not in encode(row) and "subject-01" not in encode(row)
    for state in ("blocked", "active"):
        ok(admin.patch("/api/admin/accounts/" + uid, json={"state": state}))
    assert member.post("/api/oidc/finish", json={"confirm": True}).status_code == 403
    assert ok(member.get("/api/boot"))["user"] is None
    callback(member, srv.request(member))
    ok(member.post("/api/oidc/finish", json={"confirm": True}))
    assert ok(member.get("/api/boot"))["user"]["id"] == uid


def test_second_factor_and_cancellation(lab, totp_time):
    srv, admin, uid = lab
    srv.secret = ""
    srv.activate(admin)
    member = login()
    link(srv, member)
    local_code = secrets.token_hex(8)
    secret = base64.b32encode(b"Synthetic OIDC test!").decode("ascii")
    with db(True) as c:
        c.run(
            "UPDATE accounts SET totp=?,recovery=? WHERE id=?",
            seal(secret),
            encode([digest(local_code)]),
            uid,
        )
    ok(member.post("/api/logout"))
    callback(member, srv.request(member))
    assert ok(member.get("/api/oidc/pending"))["mfa"]
    assert member.post("/api/oidc/finish", json={"confirm": True}).status_code == 428
    assert member.post("/api/oidc/finish", json={"confirm": True, "otp": "bad"}).status_code == 403
    assert not ok(member.get("/api/boot"))["user"]
    ok(member.post("/api/oidc/finish", json={"confirm": False}))
    assert not ok(member.get("/api/boot"))["user"]
    callback(member, srv.request(member))
    ok(member.post("/api/oidc/finish", json={"confirm": True, "otp": local_code}))
    assert ok(member.get("/api/boot"))["user"]["mfa"]
    assert member.post("/api/oidc/unlink", json={"password": PASS, "otp": local_code}).status_code == 403
    totp = pyotp.TOTP(secret)
    expired, valid = totp.at(totp_time, counter_offset=-1), totp.at(totp_time)
    assert expired != valid
    assert member.post("/api/oidc/unlink", json={"password": PASS, "otp": expired}).status_code == 403
    assert ok(member.get("/api/oidc/identity"))["linked"]
    ok(member.post("/api/oidc/unlink", json={"password": PASS, "otp": valid}))
    assert not ok(member.get("/api/oidc/identity"))["linked"]
    ok(member.post("/api/logout"))
    callback(member, srv.request(member), False)


def test_wrong_claims_signature_redirects_and_reused_state_are_refused(lab):
    srv, admin, _ = lab
    srv.activate(admin)
    member = login()
    link(srv, member)
    ok(member.post("/api/logout"))
    for changed in (
        {"sub": "different-same-address"},
        {"email": "other@example.test"},
        {"email_verified": "true"},
        {"iss": srv.base + "/other"},
        {"aud": ["other", srv.client]},
        {"azp": "other"},
        {"nonce": "wrong"},
        {"exp": int(time.time()) - 120},
        {"aud": "wrong"},
        {"at_hash": "wrong"},
    ):
        srv.changes = changed
        callback(member, srv.request(member), False)
        assert not ok(member.get("/api/boot"))["user"]
    srv.changes = {}
    srv.signing_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    callback(member, srv.request(member), False)
    srv.signing_key = srv.key
    srv.redirect = True
    callback(member, srv.request(member), False)
    assert not any(path.endswith("/forbidden") for _, path in srv.calls)
    assert not ok(member.get("/api/boot"))["user"]


def test_address_approval_destination_and_guard(lab, monkeypatch):
    srv, admin, _ = lab
    preview = ok(admin.post("/api/admin/oidc/preview", json={"issuer": srv.base, "internal": True}))
    assert preview["ips"] == ["127.0.0.1"] and not srv.calls
    for changes in (
        {"approved": False},
        {"ips": ["127.0.0.2"]},
        {"issuer": srv.base.replace("https:", "http:")},
        {"internal": False},
    ):
        assert admin.put("/api/admin/oidc", json=srv.config(**changes)).status_code in (403, 409, 422)
    assert not srv.calls
    srv.extras = {"token_endpoint": "https://other.invalid/token"}
    assert admin.put("/api/admin/oidc", json=srv.config()).status_code == 422
    assert len(srv.calls) == 1
    srv.extras = {}
    srv.activate(admin)
    assert admin.put("/api/admin/oidc", json=srv.config()).status_code == 409
    member = login()
    start = srv.request(member, True)
    ok(member.post("/api/logout"))
    before = len(srv.calls)
    callback(member, start, False)
    assert len(srv.calls) == before
    member = login()
    first = srv.request(member, True)

    async def rebound(*_):
        return ["127.0.0.2"]

    with monkeypatch.context() as scoped:
        scoped.setattr(oidc.network, "resolve", rebound)
        callback(member, first, False)
    assert len(srv.calls) == before

    def revoked():
        with db(True) as c:
            c.set("allowInternal", False)

    srv.on_token = revoked
    callback(member, srv.request(member, True), False)
    assert len(srv.calls) == before + 1 and srv.calls[-1] == ("POST", "/realm/token")
    assert not ok(member.get("/api/oidc/identity"))["linked"]


def test_rejects_stale_cookie_and_wrong_response_issuer(lab):
    srv, admin, _ = lab
    srv.activate(admin)
    member = login()
    first = srv.request(member, True)
    callback(member, first.split("&iss=")[0], False)
    callback(member, first, False)
    second = srv.request(member, True)
    with db(True) as c:
        c.run("UPDATE tickets SET expires=? WHERE kind='oidc.start'", now() - 1)
    callback(member, second, False)
    assert not any(method == "POST" for method, _ in srv.calls)
