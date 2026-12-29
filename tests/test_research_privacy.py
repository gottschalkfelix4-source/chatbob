"""Public-term boundaries. Network calls are restricted to the local HTTP double."""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from server import network, research
from server.db import db
from server.policy import make, principal

from .helpers import ok, start
from .test_chat import finish, question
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
