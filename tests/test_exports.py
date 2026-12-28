from io import BytesIO
from zipfile import ZipFile

from docx import Document
from pypdf import PdfReader

from server.bootstrap import stage
from server.db import db, digest, folder, migrate, now
from server.policy import resource
from server.providers import secret

from .gateway import gateway
from .helpers import account, client, ok, provider, start
from .test_chat import finish, question


def test_preload_for_initial_admin():
    key = "synthetic-" + digest("local bootstrap exercise")
    stage(key)
    migrate()
    assert key.encode() not in (folder() / "chatbob.sqlite").read_bytes()
    with client() as anon:
        assert key not in anon.get("/api/boot").text
        assert anon.get("/api/connections").status_code == 401
    with start() as a:
        catalog = ok(a.get("/api/catalog"))
        assert set(catalog["services"]) == {"stt", "tts", "embedding", "rerank", "search"}
        assert catalog["services"]["search"]["builtin"] is True
        assert catalog["models"][0]["exact"] == "Qwen4-35B-A3B"
        assert catalog["models"][0]["id"] == ok(a.get("/api/boot"))["user"]["prefs"]["model"]
        co = ok(a.get("/api/connections"))["items"][0]
        assert key not in str(co) and co["keySet"]
        with db() as c:
            assert not c.one("SELECT 1 FROM tickets WHERE kind='provider'")
            assert secret(c, resource(c, co["id"])) == key
        uid, b = account(a)
        assert ok(b.get("/api/catalog")) == {"models": [], "services": {}}
        ok(a.patch("/api/admin/accounts/" + uid, json={"role": "admin"}))
        with db() as c:
            assert c.one("SELECT role FROM accounts WHERE id=?", uid)["role"] == "admin"
        from .helpers import PASS

        ok(b.post("/api/login", json={"email": "lena@example.test", "password": PASS}))
        assert not ok(b.get("/api/connections"))["items"]
        catalog = ok(b.get("/api/catalog"))
        assert catalog["models"] == []
        assert set(catalog["services"]) == {"search"}
        assert catalog["services"]["search"]["builtin"] is True
        assert key.encode() not in (folder() / "chatbob.sqlite").read_bytes()


def test_platform_key_is_not_a_browser_or_provider_credential():
    with gateway(0.001) as gw, start() as a:
        url = f"http://127.0.0.1:{gw.server_port}/v1"
        _co, m = provider(a, url, key="synthetic-secret-provider")
        _, other = provider(a, url + "/other")
        ok(a.patch("/api/profile", json={"instructions": "Browser secret!"}))
        browser = ok(a.post("/api/send", json=question(m)))
        finish(a, browser)
        raw = ok(
            a.post("/api/security/api", json={"name": "Test", "models": [m], "actions": ["chat", "export"]})
        )["token"]
        h = {"Authorization": "Bearer " + raw}
        assert a.get("/api/v1/models").status_code == 401
        assert a.get("/api/connections", headers=h).status_code == 403
        assert (
            a.get(
                "/api/v1/models", headers={"Authorization": "Bearer " + a.cookies.get("chatbob")}
            ).status_code
            == 401
        )
        b = client()
        for value in (raw, "api:" + raw):
            b.cookies.set("chatbob", value)
            assert not ok(b.get("/api/boot"))["user"]
            assert b.get("/api/sessions").status_code == 401
        assert [x["id"] for x in ok(a.get("/api/v1/models", headers=h))["models"]] == [m]
        foreign = browser["chat"]
        for path in [
            "/api/v1/chats/" + foreign,
            "/api/v1/chats/" + foreign + "/export",
            "/api/v1/messages/" + browser["answers"][0] + "/events",
        ]:
            assert a.get(path, headers=h).status_code == 404
        for msg in [
            question(other),
            question(m, chat=foreign),
            question(m, files=[{"id": "absent"}]),
            question(m, web="always"),
        ]:
            assert a.post("/api/v1/plan", headers=h, json=msg).status_code in (403, 404, 422)
        q = question(m, "2+3")
        preview = ok(a.post("/api/v1/plan", headers=h, json=q))
        assert not preview["context"]
        api = ok(a.post("/api/v1/send", headers=h, json=q))
        assert api == ok(a.post("/api/v1/send", headers=h, json=q))
        assert "5" in a.get("/api/v1/messages/" + api["answers"][0] + "/events", headers=h).text
        base = "/api/v1/chats/" + api["chat"]
        assert ok(a.get(base, headers=h))["messages"][-1]["text"] == "5"
        assert "synthetic-secret-provider" not in a.get(base + "/export", headers=h).text
        token = ok(a.post("/api/security/api", json={"models": [m], "actions": ["chat"]}))["token"]
        h2 = {"Authorization": "Bearer " + token}
        assert a.get(base, headers=h2).status_code == 404
        different = ok(a.post("/api/v1/send", headers=h2, json=q))
        finish(a, different)
        assert different != api
        assert a.get("/api/v1/chats/" + different["chat"] + "/export", headers=h2).status_code == 403
        ok(a.delete("/api/sessions/" + digest("api:" + raw)))
        assert a.get(base, headers=h).status_code == 401
        with db(True) as c:
            c.run("UPDATE sessions SET expires=? WHERE kind='api'", now() - 1000)
        assert a.get("/api/v1/models", headers=h2).status_code == 401


def test_T05_plain_and_structured_exports():
    with gateway(0.001) as gw, start() as a:
        key = "never-in-download-823487"
        _, m = provider(a, f"http://127.0.0.1:{gw.server_port}", key=key)
        _, b = account(a)
        job = ok(a.post("/api/send", json=question(m, "Wofür steht die Summe 3.300 €?")))
        finish(a, job)
        ok(a.post("/api/files/new", json={"name": "Beispiel.txt", "text": "Meine Testdatei"}))
        base = "/api/chats/" + job["chat"] + "/export?format="
        for ext in ("json", "md", "txt", "docx", "pdf"):
            assert b.get(base + ext).status_code == 404
            res = a.get(base + ext)
            assert res.status_code == 200 and key.encode() not in res.content
            if ext == "docx":
                text = "\n".join(p.text for p in Document(BytesIO(res.content)).paragraphs)
            elif ext == "pdf":
                text = "\n".join(p.extract_text() for p in PdfReader(BytesIO(res.content)).pages)
            else:
                text = res.content.decode()
            assert "3.300" in text and "Speicher" in text
        for who, is_admin in ((a, True), (b, False)):
            data = who.get("/api/profile/export")
            assert data.status_code == 200
            with ZipFile(BytesIO(data.content)) as z:
                all_data = b" ".join(z.read(n) for n in z.namelist())
                assert (b"3.300" in all_data) == is_admin
                assert (b"Meine Testdatei" in all_data) == is_admin
                assert (
                    key.encode() not in all_data
                    and b"argon2" not in all_data
                    and b"tickets" not in all_data
                )
        ok(a.put("/api/drafts/home:new:base", json={"text": "Test"}))
        assert ok(a.delete("/api/profile/drafts"))["deleted"] == 1
