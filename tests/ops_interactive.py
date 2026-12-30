"""Run via stdin in a throwaway app container. One real TLS site, no remote accounts."""

import os
import ssl
import threading
import time
from datetime import UTC, datetime, timedelta
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from fastapi.testclient import TestClient

from server import browser_transport, network
from server.db import db, decode, encode, setup_code
from server.main import app

SITE = "museum.example"
ROOT = "https://" + SITE + "/"
API = "/api/browser"
HEAD = {"X-Chatbob": "1"}
PASSWORD = "Synthetic Chatbob 358!"
FORM = "Fiktives-Museum-321!"
REQUESTS = []
CSS = """body{font:16px/1.5 system-ui,sans-serif;color:#142e31;background:#f6f5ee;margin:0}
header{background:#163734;color:white;padding:13px 6%;font-size:17px}
main{width:88%;max-width:560px;margin:6% auto}h1{font:normal 34px/1.15 Georgia,serif;margin:12px 0}
p{margin:8px 0 16px}label{display:block;font-weight:600}input{display:block;width:100%;margin:4px 0 12px;
font:inherit;box-sizing:border-box;padding:8px;border:1px solid #6b7976;background:white;border-radius:4px}
button{color:white;background:#185049;border:none;border-radius:4px;padding:10px 20px;font:bold 16px system-ui}
a{color:#185049} small{color:#435653}"""
LOGIN = """<h1>Mitarbeiterbereich</h1><p>Für den Zugriff auf das Magazin bitte anmelden.</p>
<form action="/anmelden" method="post">
<label>Kürzel<input name="name" autocomplete="off"></label>
<label>Passwort<input type="password" name="password" autocomplete="off"></label>
<button>Anmelden</button></form>
<script>document.cookie="probe=bereit; path=/; secure";</script>"""


def document(body):
    return (
        '<!doctype html><html lang="de"><meta charset="utf-8"><title>Museum am See</title><style>'
        + CSS
        + "</style><header>Museum am See</header><main>"
        + body
        + "</main></html>"
    )


class Site(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, body, code=200, headers=None, mime="text/html; charset=utf-8"):
        payload = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(payload)))
        for key, value in headers or []:
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(payload)

    def verify(self):
        assert self.headers["host"] == SITE
        assert "chatbob=" not in self.headers.get("Cookie", "")
        assert not self.headers.get("x-chatbob") and not self.headers.get("authorization")
        assert not self.headers.get("referer")
        REQUESTS.append((self.command, self.path))
        return SimpleCookie(self.headers.get("Cookie", ""))

    def do_GET(self):
        jar = self.verify()
        if self.path == "/":
            self.send(document(LOGIN), headers=[("Set-Cookie", "serverProbe=1; HttpOnly; Secure; Path=/")])
        elif self.path == "/konto":
            if "museum" not in jar:
                self.send(
                    document(
                        '<h1>Ohne Anmeldung</h1><p id="state"></p><script>document.getElementById("state").innerText=localStorage.getItem("login")||"Leer"</script>'
                    ),
                    401,
                )
                return
            user = jar["museum"].value
            assert user in ("Nika", "Lena")
            self.send(
                document(f"""<h1>Willkommen, {user}</h1>
             <p id="state"></p><button id="save">Vormerken</button><p id="saved"></p>
             <p><a href="/ausstellung">Zur Ausstellung</a></p>
             <p><a href="/material">Material laden</a></p><p><a href="/abmelden">Abmelden</a></p>
             <script>const last=localStorage.getItem("login")||"Leer";
             document.getElementById("state").innerText="Vorher: "+last;
             localStorage.setItem("login","{user}");
             document.getElementById("save").onclick=async()=>{{
               const r=await fetch("/vormerken",{{method:"POST",headers:{{"Content-Type":"application/json"}},body:JSON.stringify({{termin:"Mittwoch"}})}});
               document.getElementById("saved").innerText=await r.text();
             }};</script>""")
            )
        elif self.path == "/ausstellung":
            self.send(
                document(
                    '<h1>Am alten Anleger</h1><p>Das Archiv öffnet am Mittwoch.</p><a href="/konto">Konto</a>'
                )
            )
        elif self.path == "/material":
            self.send(
                document(
                    '<h1>Magazin</h1><p id="out">In Vorbereitung</p><link rel="stylesheet" href="/farbe.css"><script src="/liste.js"></script><img src="https://fremd.example/bild"><iframe src="/frame"></iframe>'
                )
            )
        elif self.path == "/farbe.css":
            self.send("h1{color:navy}", mime="text/css")
        elif self.path == "/liste.js":
            self.send("document.querySelector('#out').innerText='Katalog bereit';", mime="text/javascript")
        elif self.path == "/abmelden":
            self.send("", 303, [("Set-Cookie", "museum=; Max-Age=0; Path=/; Secure"), ("Location", "/")])
        elif self.path == "/fremd":
            self.send("", 302, [("Location", "https://fremd.example/")])
        else:
            self.send("Gesperrt", 403)

    def do_POST(self):
        jar = self.verify()
        raw = self.rfile.read(int(self.headers["Content-Length"])).decode()
        if self.path == "/anmelden":
            fields = parse_qs(raw)
            name = fields.get("name", [""])[0]
            if (
                self.headers.get("Origin") != ROOT[:-1]
                or name not in ("Nika", "Lena")
                or fields.get("password") != [FORM]
                or "serverProbe" not in jar
                or "probe" not in jar
            ):
                self.send(document("<h1>Anmeldung prüfen</h1>"), 403)
                return
            self.send(
                "",
                303,
                [
                    ("Set-Cookie", "museum=" + name + "; Path=/; Secure; HttpOnly; SameSite=Strict"),
                    ("Location", "/konto"),
                ],
            )
        elif self.path == "/vormerken" and "museum" in jar and raw == '{"termin":"Mittwoch"}':
            self.send("Termin vorgemerkt", mime="text/plain")
        else:
            self.send("Abgewiesen", 403)


def site():
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, SITE)])
    now = datetime.now(UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=1))
        .not_valid_after(now + timedelta(days=1))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName(SITE)]), False)
        .sign(key, hashes.SHA256())
        .public_bytes(serialization.Encoding.PEM)
    )
    path = Path("/tmp/fixture.pem")
    path.write_bytes(
        cert
        + key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        )
    )
    server = ThreadingHTTPServer(("127.0.0.1", 443), Site)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(str(path))
    path.unlink()
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    # Override only test DNS and trust. Use Chatbob's regular pinned TCP client,
    # hostname verification, limits, HTTP parsing, headers and redirect handling.
    async def resolve(url, internal=False):
        assert not internal and url.startswith(ROOT)
        return ["127.0.0.1"]

    network.resolve = resolve
    browser_transport.PUBLIC_CONFIG = {**browser_transport.PUBLIC_CONFIG, "ca": cert.decode()}
    return server


def ok(resp):
    assert FORM not in resp.text and "serverProbe" not in resp.text and "museum=" not in resp.text
    if not 200 <= resp.status_code < 300:
        raise AssertionError((resp.status_code, resp.json().get("detail", "")[:160]))
    return resp.json()


def call(c, path, **data):
    return ok(c.post(path, json=data))


def setup(c):
    call(
        c,
        "/api/setup",
        email="ada@example.test",
        password=PASSWORD,
        name="Ada",
        code=setup_code(),
        registration="pending",
    )
    accounts = ["Lena", "Nika"]
    if os.getenv("BROWSER_FIXTURE_UI") == "yes":
        # Dedicated users for concurrent profiles and touch. Keep normal login limits enabled.
        accounts.extend(["Jana", "Finn"])
    for name in accounts:
        call(
            c,
            "/api/admin/accounts",
            email=name.lower() + "@example.test",
            name=name,
            password=PASSWORD,
            groups=[],
        )
    with db(True) as con:
        rights = decode(con.one("SELECT rights FROM groups WHERE id='all'")["rights"])
        con.run(
            "UPDATE groups SET rights=? WHERE id='all'", encode(sorted(set(rights) | {"web", "research"}))
        )
    policy = ok(c.get(API + "/targets"))
    return ok(c.put(API + "/targets", json={"hosts": [SITE], "interactive": [SITE], "rev": policy["rev"]}))


def client():
    return TestClient(app, headers=HEAD, base_url="http://localhost")


class Session:
    def __init__(self, c, path=""):
        self.c = c
        self.last = call(c, API + "/interactive", url=ROOT + path, width=816, height=730, scope={})
        self.path = API + "/sessions/" + self.last["session"]["id"]
        self.wait(requests=1)

    def command(self, action, **kw):
        self.last = call(
            self.c, self.path + "/control", action=action, generation=self.last["generation"], **kw
        )
        assert not self.last["stale"], action
        return self.last

    def wait(self, *, label="", requests=None):
        for _ in range(50):
            fields = (self.last.get("view") or {}).get("visible", [])
            if (not label or any(i["label"] == label for i in fields)) and (
                requests is None or len(self.last["requests"]) == requests
            ):
                return
            time.sleep(0.06)
            self.command("screen")
        raise AssertionError(
            (
                label,
                requests,
                self.last["session"]["steps"],
                len(self.last["requests"]),
                self.last["blocked"],
                self.last["url"],
                [f["label"] for f in fields],
            )
        )

    def decide(self, approve=True):
        tickets = [v["ticket"] for v in self.last["requests"]]
        self.last = call(self.c, self.path + "/decision", tickets=tickets, approve=approve)
        return self.last["status"]

    def click(self, label):
        self.wait(label=label)
        b = next(i for i in self.last["view"]["visible"] if i["label"] == label and i["action"])
        self.command("click", x=b["x"], y=b["y"])

    def enter(self, label, value, secret):
        self.click(label)
        focus = self.last["view"]
        assert focus["secret"] == secret and focus["editable"]
        self.command("insert", value=value, focus=focus["focus"], secret=secret)

    def login(self, name, decline_first=False):
        assert self.decide() == [200]
        self.wait(label="Kürzel")
        assert self.last.get("image") or self.command("screen", fresh=True).get("image")
        self.enter("Kürzel", name, False)
        self.enter("Passwort", FORM, True)
        count = len(REQUESTS)
        self.click("Anmelden")
        self.wait(requests=1)
        offer = self.last["requests"][0]
        assert offer["method"] == "POST" and offer["cookies"] and offer["fields"] == ["name", "password"]
        assert offer["url"] == ROOT + "anmelden" and len(REQUESTS) == count
        if decline_first:
            refused = offer["ticket"]
            assert self.decide(False) == []
            self.wait(label="Anmelden")
            assert len(REQUESTS) == count
            self.click("Anmelden")
            self.wait(requests=1)
            retry = self.last["requests"][0]
            assert retry["ticket"] != refused and retry["method"] == "POST"
            assert len(REQUESTS) == count
        assert self.decide() == [303]
        self.wait(requests=1)
        assert len(REQUESTS) == count + 1 and self.last["requests"][0]["url"] == ROOT + "konto"
        assert self.decide() == [200]
        self.wait(label="Willkommen, " + name)
        self.wait(label="Vorher: Leer")

    def end(self):
        ok(self.c.delete(self.path))
        assert self.c.get(self.path).status_code == 404


def prove():
    with client() as admin:
        policy = setup(admin)
        assert ok(admin.get(API + "/engine")) == {"ready": True, "secure": True}
        # Use the same lifespan & event loop with two separate authenticated cookies.
        cookies = [admin.cookies.get("chatbob")]
        for who in ("nika", "lena"):
            admin.cookies.clear()
            call(admin, "/api/login", email=who + "@example.test", password=PASSWORD)
            cookies.append(admin.cookies.get("chatbob"))

        def switch(n):
            admin.cookies.clear()
            admin.cookies.set("chatbob", cookies[n])

        switch(1)
        a = Session(admin)
        assert not REQUESTS
        a.login("Nika", decline_first=True)
        switch(2)
        assert admin.get(a.path).status_code == 404
        b = Session(admin)
        b.login("Lena")
        # A second tab from the SAME Chatbob login also starts without the site's cookies or storage.
        second_tab = Session(admin, "konto")
        assert second_tab.decide() == [401]
        second_tab.wait(label="Leer")
        assert (
            admin.post(
                API + "/interactive", json={"url": ROOT, "width": 500, "height": 700, "scope": {}}
            ).status_code
            == 429
        )
        second_tab.end()
        # A previous process may still be shutting down when the next user takes
        # the slot. Neither its profile nor a transient capacity error may escape.
        replacement = Session(admin, "konto")
        assert replacement.decide() == [401]
        replacement.wait(label="Leer")
        replacement.end()
        b.command("pause")
        assert b.last["session"]["paused"] and not b.last.get("image")
        b.command("resume")
        b.wait(label="Willkommen, Lena")
        b.click("Abmelden")
        assert b.decide() == [303]
        b.wait(requests=1)
        assert b.decide() == [200]
        b.command("go", url=ROOT + "konto")
        b.wait(requests=1)
        assert b.decide() == [401]
        b.wait(label="Lena")
        b.end()
        switch(1)
        a.command("go", url=ROOT + "konto")
        a.wait(requests=1)
        assert a.decide() == [200]
        a.wait(label="Vorher: Nika")
        assert "Willkommen, Nika" in str(a.last["view"])
        a.click("Vormerken")
        a.wait(requests=1)
        assert a.decide(False) == []
        assert not any(url == "/vormerken" for _, url in REQUESTS)
        a.click("Vormerken")
        a.wait(requests=1)
        assert a.decide() == [200]
        a.wait(label="Termin vorgemerkt")
        assert REQUESTS.count(("POST", "/vormerken")) == 1
        a.click("Material laden")
        a.wait(requests=1)
        assert a.decide() == [200]
        a.wait(requests=2)
        assert all(r["asset"] for r in a.last["requests"])
        assert a.decide() == [200, 200]
        a.wait(label="Katalog bereit")
        assert not any(url == "/frame" for _, url in REQUESTS)
        a.end()
        fresh = Session(admin, "konto")
        assert fresh.decide() == [401]
        fresh.wait(label="Leer")
        fresh.command("go", url=ROOT + "anmelden")
        fresh.wait(requests=1)
        pending = fresh.last["requests"][0]["ticket"]
        switch(0)
        ok(admin.put(API + "/targets", json={"rev": policy["rev"], "hosts": [SITE], "interactive": []}))
        switch(1)
        assert (
            admin.post(fresh.path + "/decision", json={"tickets": [pending], "approve": True}).status_code
            == 404
        )
        assert ("GET", "/anmelden") not in REQUESTS
        assert REQUESTS.count(("POST", "/anmelden")) == 2
        with db() as c:
            records = str(c.all("SELECT * FROM audit")) + str(c.all("SELECT * FROM usage"))
            assert all(value not in records for value in (FORM, SITE, "serverProbe", "museum=", pending))
            assert not c.all("SELECT id FROM resources WHERE kind='chat'")
        for file in Path(os.environ["CHATBOB_DATA"]).rglob("*"):
            if file.is_file():
                assert not any(
                    term in file.read_bytes()
                    for term in (FORM.encode(), b"serverProbe=1", b"museum=Nika", pending.encode())
                )
        print(
            "TLS, JavaScript, two accounts and three profiles, limit, immediate slot reuse, pause, cookies, redirect, login retry, JS POST, grouped assets, end and revocation passed."
        )
        print("Confirmed HTTP requests:", len(REQUESTS))


def prove_expiration():
    """Observe the real timers without changing any clock, guard or worker limits."""

    def now():
        return time.time_ns() // 1_000_000

    with client() as admin:
        setup(admin)
        start = now()

        def mark(msg):
            print(f"{(now() - start) / 1000:6.1f}s", msg, flush=True)

        active = Session(admin)
        active.login("Nika")
        deadline = active.last["session"]["expires"]
        assert 1190_000 < deadline - start < 1210_000
        paused = Session(admin)
        paused.login("Lena")
        paused.command("pause")
        idle_limit = paused.last["session"]["idle"]
        assert 295000 < idle_limit - now() <= 300000
        pending = Session(admin, "unapproved")
        request = pending.last["requests"][0]
        ticket_limit = request["expires"]
        assert 80_000 < ticket_limit - now() <= 85000
        assert len(REQUESTS) == 6
        mark("3 live profiles, two logged in, one paused and one outstanding grant")
        abandoned = None
        last_report = 0
        lost_at = None
        while now() < deadline - 1100:
            current = now()
            if paused and current >= idle_limit:
                assert admin.get(paused.path).status_code in (404, 410)
                assert admin.post(paused.path + "/control", json={"action": "resume"}).status_code in (
                    404,
                    410,
                )
                paused = None
                mark("5-minute idle timeout discarded the paused profile despite ongoing screen updates")
                probe = Session(admin, "konto")
                assert probe.decide() == [401]
                probe.wait(label="Leer")
                probe.end()
                mark("Newly admitted profile has no cookie and no storage from either login")
            elif paused and current < idle_limit - 2000:
                state = paused.command("screen")
                assert not state["view"] and not state["image"] and state["session"]["idle"] == idle_limit
            if pending and current > ticket_limit:
                result = admin.post(
                    pending.path + "/decision", json={"approve": True, "tickets": [request["ticket"]]}
                )
                assert result.status_code in (404, 409, 410), result.status_code
                assert len(REQUESTS) == 6 and ("GET", "/unapproved") not in REQUESTS
                pending = None
                mark("85-second approval expired before sending. No request reached the test site")
                abandoned = Session(admin, "konto")
                assert abandoned.decide() == [401]
                abandoned.wait(label="Leer")
                lost_at = now()
            elif pending and current < ticket_limit - 2500:
                assert pending.command("screen")["requests"][0]["ticket"] == request["ticket"]
            if abandoned and lost_at and current > lost_at + 48000:
                result = admin.post(abandoned.path + "/control", json={"action": "screen"})
                assert result.status_code in (404, 409, 410, 502), result.status_code
                assert admin.get(abandoned.path).status_code == 404
                abandoned = None
                mark("A disconnected worker session could not be reused after the socket timeout")
            if now() >= deadline - 1100:
                break
            latest = active.command("hover", x=5, y=5)
            assert latest["session"]["expires"] == deadline
            assert not latest["requests"]
            if now() - start >= last_report + 60000:
                last_report = now() - start
                assert "Willkommen, Nika" in str(latest["view"])
                mark("Active session remains authenticated. Absolute expiry unchanged")
            next_check = deadline + 600
            if paused:
                next_check = min(next_check, idle_limit + 300)
            if pending:
                next_check = min(next_check, ticket_limit + 300)
            if abandoned and lost_at:
                next_check = min(next_check, lost_at + 48500)
            time.sleep(max(0.1, min(15, (next_check - now()) / 1000)))
        time.sleep(max(0, (deadline + 700 - now()) / 1000))
        assert not any([paused, pending, abandoned])
        assert admin.get(active.path).status_code in (404, 410)
        assert admin.post(active.path + "/control", json={"action": "screen"}).status_code in (404, 410)
        assert ("GET", "/unapproved") not in REQUESTS
        mark("Active session expired at 20 minutes, despite interaction")
        fresh = Session(admin, "konto")
        assert fresh.decide() == [401]
        fresh.wait(label="Leer")
        fresh.end()
        assert len(REQUESTS) == 9
        mark("Reopening after expiry requires a new sign-in, no account storage retained")


if __name__ == "__main__":
    if (
        not __debug__
        or os.getenv("CHATBOB_DATA") != "/tmp/browser-test"
        or os.geteuid() != 10001
        or Path("/tmp/browser-test").exists()
    ):
        raise RuntimeError("Only in an empty test container")
    server = site()
    try:
        if os.getenv("BROWSER_FIXTURE_UI") == "yes":
            import uvicorn

            with client() as c:
                setup(c)
            uvicorn.run(app, host="0.0.0.0", port=8177, access_log=False, proxy_headers=False)
        elif os.getenv("BROWSER_FIXTURE_TIMED") == "yes":
            prove_expiration()
        else:
            prove()
    finally:
        server.shutdown()
