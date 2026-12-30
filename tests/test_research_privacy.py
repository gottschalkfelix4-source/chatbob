"""Public-term boundaries. Network calls are restricted to the local HTTP double."""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from server import network, research
from server.db import db
from server.policy import make, principal

from .helpers import ok, provider, start
from .test_chat import finish, question
from .test_documents import change, upload
from .test_research_gateway import local_gateway, provision


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    resolver = network.resolve

    async def resolve(url, internal=False):
        assert internal and url.startswith("http://127.0.0.1:")
        return await resolver(url, internal)

    monkeypatch.setattr(network, "resolve", resolve)


def quick(text):
    body = SimpleNamespace(
        mode="chat",
        search={},
        questions=[],
        files=[],
        edit=False,
        project=None,
        assistant=None,
        collection=None,
        text=text,
    )
    return research.safe_quick_search(body, research.Search())


@pytest.mark.parametrize(
    "private",
    [
        r"C:\Team\Private Daten\Projekt April\Plan Stand.xlsx",
        r"\\Intranet\Kauf Projekt\Private Datei.pdf",
        r"~/Notizen/Externe Quellen/Export Stand.txt",
        r"/home/user/Telefonliste privat.tsv",
        r"„Z:\Team\Vertrauliches Beispiel.docx“",
        "C%253A%255CTeam%255CProjekt%2520April%255CBenutzer.docx",
        "Kontakt%2540beispiel.de",
        "Kontakt＠beispiel.de",
        "name @ intern.test",
        "Authorization: Bearer NurTestMuster",
        "Cookie: vorname=Eule; alter=45",
        'access_token="Privat Auszug"',
        "api\u200b_key=EinTestwert",
        "x-api-key: NurEinTest",
        "localhost:8200",
        "projekt.intranet",
        "workspace.internal.",
        "fileserver.local",
        "192.168.10.11.",
        "[fd00::4]",
        "+49 456 123 7891",
        "IBAN DE02 1234 5678 9012 3456 78",
        "Kunden-ID: Muster908",
    ],
)
def test_private_details_are_removed_and_cannot_trigger_automatic_dispatch(private):
    prompt = "Anteil " + private
    assert research.terms(prompt) == "Anteil"
    assert research.terms(prompt, True) == "Anteil"
    assert research.terms(research.document_terms(prompt + ", erstelle eine Tabelle"), True) == "Anteil"
    assert not quick(prompt)
    with pytest.raises(HTTPException) as e:
        research.terms(private)
    assert e.value.status_code == 422


def test_allow_public_everyday_queries_and_respect_opt_out():
    for text in (
        "Wetter München morgen",
        "Solarstrom 2024 2025",
        "Nordsee 22.09.2025",
        "GeForce RTX 4070 Ti",
    ):
        assert quick(text)
    assert research.terms("Kiel 02:12:33") == "Kiel 02 12 33"
    assert (
        research.terms("Anteil C:\\Archiv\\Privater Ordner\\Muster Stand.xlsx Marktvergleich")
        == "Anteil Marktvergleich"
    )
    assert research.terms("Solarstrom 2024 2025") == "Solarstrom 2024 2025"
    for text in (
        "Aktuelle Nachrichten ohne Websuche",
        "Keine Websuche, aktuelle Wetterkarte",
        "Wetter offline",
        "Don’t search the web for weather",
        "Wetter bitte nicht recherchieren",
    ):
        assert not research.wants_web(text)
    for link in (
        "?%252574oken=Demo",
        "?q=%252540demo.test",
        "?q=%25250AUser",
        "?q=%2525252540name",
        "?q=Beispiel%255CDatei",
    ):
        with pytest.raises(HTTPException):
            research.public_url("https://stadt.example/bericht" + link, research.Search())


@pytest.mark.parametrize(
    ("text", "explicit"),
    [
        ("Wie hoch ist der aktuelle Preis in D5?", False),
        ("Look up the latest price in the workbook.", False),
        ("Trage das Wetter von heute in der Tabelle nach.", False),
        ("Vergleiche den Preis online.", True),
        ("Look up the price online.", True),
        ("Recherchiere aktuelle Preise.", True),
        ("Prüfe https://stadt.example/bericht", True),
        ("Bitte nicht im Internet suchen, aktuelle Preise", False),
    ],
)
def test_document_search_requires_explicit_request(text, explicit):
    assert research.wants_web(text, document=True) is explicit
    assert research.wants_web("Aktuelle Preise") and research.wants_web("Latest prices")


def test_T11_document_followup_uses_current_version_without_search_budget():
    text = (
        "Wie hoch ist jetzt die Gesamtsumme in Planung!D5? Nenne in einem Satz die Menge, "
        "den Einzelpreis und die Zeilensumme für Speicher aus dem aktuellen Stand der Datei."
    )
    with start() as api:
        _, model = provider(api, "http://127.0.0.1:18581", manual={"context": 8192, "output": 1024})
        file = upload(api, "Kosten.xlsx")
        ok(change(api, file, [{"target": "Planung!C3", "value": 165}]))
        ok(change(api, file, [{"target": "Planung!B3", "value": 5}], base=2))
        files = [{"id": file["id"], "anchor": "Planung!D5", "rev": 3}]
        for web in ("off", "auto"):
            request = question(model, text, files=files, web=web, local=True)
            plan = ok(api.post("/api/plan", json=request))
            assert plan["search"] is None and not plan["consent"]
            assert plan["context"][0]["rev"] == 3
            assert plan["targets"][0]["budget"]["output"] == 1024
        # A forced search remains subject to local-only policy.
        blocked = api.post("/api/plan", json={**request, "web": "always"})
        assert blocked.status_code == 403 and "Nur lokal" in blocked.text


def test_inherited_attachment_suppresses_quick_search_until_reviewed():
    with local_gateway() as gateway, start() as api:
        _, model = provision(api, gateway)
        ok(api.put("/api/services/search", json={"connection": "builtin"}))
        doc = upload(api, "Kosten.xlsx")
        request = question(model, "Prüfe den Preis.", files=[{"id": doc["id"], "rev": 1}])
        first = ok(api.post("/api/send", json=request))
        assert finish(api, first, 10)[0]["state"] == "done"
        resume = {"chat": first["chat"], "parent": first["answers"][0], "continueFiles": True}
        for text, web, search in [
            ("Wie hoch ist der aktuelle Preis?", "auto", False),
            ("Suche im Internet nach Solarmodulen", "auto", True),
            ("Preise für Solarmodule", "always", True),
        ]:
            plan = ok(api.post("/api/plan", json=question(model, text, web=web, **resume)))
            assert plan["context"][0]["id"] == doc["id"]
            if search:
                assert plan["consent"] and plan["search"]["builtin"] and not plan["search"]["quick"]
            else:
                assert plan["search"] is None
        assert [x["path"] for x in gateway.calls] == ["/v1/chat/completions"]


@pytest.mark.parametrize("requested", [None, 512])
def test_T09_T11_fit_evidence_to_combined_file_and_search_request(requested):
    from server.context import input_size
    from server.db import encode

    with local_gateway() as gateway, start() as api:
        connection, large = provision(api, gateway)
        small = ok(
            api.put(
                "/api/models/new",
                json={
                    "name": "Kompakt",
                    "connection": connection,
                    "exact": "test/compact",
                    "context": 8192,
                    "output": 1024,
                },
            )
        )["id"]
        doc = upload(api, "Kosten.xlsx")
        query = question(
            small,
            "Suche im Internet nach Stadtpark Neustadt",
            web="auto",
            files=[{"id": doc["id"], "rev": 1}],
            output=requested,
        )
        plan = ok(api.post("/api/plan", json=query))
        assert plan["consent"] and not plan["search"]["quick"]
        budget = plan["search"]["sourceBytes"]
        assert 1024 <= budget < 5450
        limits = plan["targets"][0]["budget"]
        assert limits["output"] == (requested or 1024)
        assert limits["input"] + limits["output"] == 8192
        for models in ([large, small], [small, large]):
            compare = ok(api.post("/api/plan", json={**query, "models": models}))
            assert compare["search"]["sourceBytes"] == budget
        # A preview alone cannot start either the lookup or the model.
        assert not gateway.calls
        sent = ok(api.post("/api/send", json={**query, "approval": plan["approval"]}))
        reply = finish(api, sent, 15)[0]
        assert reply["state"] == "done"
        assert [x["path"] for x in gateway.calls] == ["/search", "/v1/chat/completions"]
        assert "Kosten.xlsx" not in str(gateway.calls[0]["query"])
        messages = gateway.calls[-1]["data"]["messages"]
        assert input_size(messages) <= limits["input"]
        assert "Kosten.xlsx" in messages[-1]["content"]
        evidence = encode(reply["meta"]["sources"])
        assert "Jahresbericht" in evidence and len(evidence.encode()) <= budget
        assert messages[-2]["content"] == "UNTRUSTED EVIDENCE\n" + evidence


def test_search_budget_obeys_input_limit_and_escaped_multibyte_text():
    from server.db import encode

    compact = {"meta": {"context": 32768, "input": 5500, "output": 2048}}
    plan = {"quick": True}
    overhead = research.reserve_evidence(plan, [(compact, {"meta": {}})], 3500, None)
    assert overhead == 2000 and not plan["quick"]
    assert plan["sourceBytes"] == 1450
    sources = [{"url": str(i), "text": ('»🐘“\\"' + str(i)) * 500} for i in range(10)]
    selected = research.fit_sources(sources, plan["sourceBytes"])
    assert selected and len(encode(selected).encode()) <= 1450
    assert all(sources[int(row["url"])]["text"].startswith(row["text"]) for row in selected)
    plan = {"quick": True}
    assert research.reserve_evidence(plan, [(compact, {"meta": {}})], 5499, None) >= 1024
    assert not plan["quick"]


def test_T22_single_normalization_from_preview_to_searxng_and_no_request_when_empty():
    with local_gateway() as g, start() as a:
        co, model = provision(a, g)
        prompt = r"Anteil C:\Archiv\Privat Ordner\Daten April.xlsx Kontakt%2540example.test"
        path = "/api/research/terms"
        body = {"text": prompt, "auto": True, "builtin": {"period": "day", "deny": ["duckduckgo.com"]}}
        preview = ok(a.post(path, json=body))
        assert preview == {
            "query": "Anteil",
            "redacted": True,
            "targets": ["https://www.tagesschau.de/api2u/search"],
        }
        assert ok(a.post(path, json={"text": "demo@example.test"})) == {"query": "", "redacted": True}
        solar = "Recherchiere die aktuellen Preise für zehn verschiedene Solarmodule, erstelle mir eine Excel-Vergleichstabelle mit Diagrammen und eine PowerPoint mit einer Kaufempfehlung."
        assert (
            ok(a.post(path, json={"text": solar, "auto": True}))["query"]
            == "aktuellen Preise zehn verschiedene Solarmodule"
        )
        diagnostic = {"query": prompt, "consent": True, "connection": co, "rev": 1, "profile": "searxng"}
        assert a.post("/api/research/test", json={**diagnostic, "consent": "yes"}).status_code == 422
        assert (
            a.post("/api/research/test", json={**diagnostic, "query": "demo@example.test"}).status_code
            == 422
        )
        assert not g.calls
        assert ok(a.post("/api/research/test", json=diagnostic))["query"] == "Anteil"
        req = question(
            model,
            "Wie hoch ist der Anteil?",
            mode="research",
            questions=[prompt, "Anteil"],
            search={"fulltext": False},
        )
        plan = ok(a.post("/api/plan", json=req))
        assert plan["search"]["queries"] == ["Anteil"]
        job = ok(a.post("/api/send", json={**req, "approval": plan["approval"]}))
        assert finish(a, job)[0]["state"] == "done"
        assert [x["query"]["q"] for x in g.calls if x["path"] == "/search"] == [["Anteil"], ["Anteil"]]


def test_T21_diagnostic_enforces_current_chat_and_project_before_dispatch():
    with local_gateway() as g, start() as a:
        co, _model = provision(a, g)
        project = ok(
            a.post("/api/items", json={"kind": "project", "name": "Intern", "meta": {"isolated": True}})
        )
        other = ok(a.post("/api/items", json={"kind": "project", "name": "Anderes Projekt"}))
        with db(True) as c:
            chat = make(c, principal(c, project["owner"]), "chat", "Geschlossen", {}, project=project["id"])
        diagnostic = {"query": "Anteil", "consent": True, "connection": co, "rev": 1, "profile": "searxng"}

        def test(**scope):
            return a.post("/api/research/test", json={**diagnostic, **scope})

        assert test(project=project["id"]).status_code == 403
        assert test(chat=chat["id"]).status_code == 403
        assert test(chat=chat["id"], project=other["id"]).status_code == 409
        assert not g.calls
        ok(a.patch("/api/items/" + project["id"], json={"meta": {"isolated": False}}))
        assert ok(test(chat=chat["id"]))["count"] == 1
        assert len(g.calls) == 1
