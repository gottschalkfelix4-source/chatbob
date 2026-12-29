"""T22. All HTTP traffic is restricted to the synthetic loopback gateway."""

from contextlib import asynccontextmanager
from io import BytesIO
from types import SimpleNamespace
from zipfile import ZipFile

import pytest
from docx import Document
from pypdf import PdfReader

from server import network, research, web_crawler
from server.db import db, decode, encode
from server.research_evidence import LIMIT, check_citations, review

from .helpers import account, ok, start
from .test_chat import finish, question
from .test_research import send
from .test_research_gateway import local_gateway, provision


@pytest.fixture(autouse=True)
def local(monkeypatch):
    from .evidence.ui_server import public_site

    monkeypatch.setattr(web_crawler, "outbound_client", public_site)
    resolver = network.resolve

    async def resolve(url, internal=False):
        assert internal and url.startswith("http://127.0.0.1:")
        return await resolver(url, internal)

    monkeypatch.setattr(network, "resolve", resolve)


def markup(answer):
    sources = [
        {
            "url": "https://stadt.example/bericht",
            "kind": "fulltext",
            "text": "🌳 Parkbericht. Die Anlage bietet 41 Sitzplätze. Im Süden gilt ein Eintritt von 12,50 Euro.",
        },
        {
            "url": "https://institut.example/vergleich",
            "kind": "snippet",
            "text": "Die Quote beträgt 58 Prozent.",
        },
        {"url": "https://x.com/Info/status/123", "kind": "social", "text": "Ich mag die neue Anlage."},
    ]
    extra = {"sources": sources}
    text = check_citations(answer, extra)
    return text, extra, review(text, sources)["rows"]


@pytest.mark.parametrize("detail", [{}, {"text": None}, {"text": "   ", "kind": "snippet"}])
def test_link_alone_never_confirms_a_value_or_breaks_the_other_sources(detail):
    from server.research_report import sections

    url = "https://stadt.example/bericht"
    link = {"url": url, "origin": "stadt.example", "title": "Kosten 400 Euro", **detail}
    second = {**link, "url": url + "/2", "kind": "fulltext", "text": "Jahreskarte kostet 35 Euro."}
    packet = {"sources": [link, second]}
    text = check_citations("Der Zaun kostet 400 Euro [1]. Die Jahreskarte kostet 35 Euro [2].", packet)
    first, other = review(text, packet["sources"])["rows"]
    assert packet["uncited"] and packet["citations"] == [1, 2]
    assert first["missing"] and not first["highlights"]
    assert not other["missing"] and other["highlights"][0]["number"] == 2
    content = [part for _, parts in sections(text, packet, "done") for part, _ in parts]
    assert "Kein Textauszug verfügbar." in content


def test_repeated_references_mark_the_right_passage_and_numbers():
    text, meta, rows = markup(
        "## Kurzantwort\nDie Anlage bietet 41 Sitzplätze [1]. Im Süden kostet der Eintritt 12.5 € [1]. "
        "Einige Plätze bleiben gesperrt. Die Quote beträgt 61 % [2]."
        "\n\nWelche Quelle gilt?\n\nDie Anlage wird gelobt [3]."
    )
    assert text.count("[1](#source-1)") == 2 and meta["citations"] == [1, 2, 3]
    assert meta["uncited"]
    assert meta["citationReview"] == {
        "total": 5,
        "unlinked": 1,
        "numbers": 1,
        "snippet": 1,
        "opinion": 1,
        "limited": False,
    }
    source = meta["sources"][0]["text"]
    assert [source[slice(*r["highlights"][0]["span"])] for r in rows[:2]] == [
        "Die Anlage bietet 41 Sitzplätze.",
        "Im Süden gilt ein Eintritt von 12,50 Euro.",
    ]
    assert [r["occurrences"] for r in rows] == [[0], [1], [], [2], [3]]
    assert rows[2]["text"] == "Einige Plätze bleiben gesperrt."
    assert rows[3]["missing"] == ["61 %"] and rows[4]["opinionOnly"]


@pytest.mark.parametrize("reference", ["[1,2]", "[1 – 2]", "[Quellen 1; 2]", "[Sources 1—2]", "[1][2]"])
def test_grouped_and_trailing_citations_do_not_cover_other_sentences(reference):
    text, meta, rows = markup(
        "Quote und Angebot sind verschieden. " + reference + " Die Öffnungszeiten fehlen."
        "\n\n| Thema | Wert | Quelle |\n|---|---:|---|\n| Plätze | 41 | [1] |\n| Quote | 58 % | [2] |"
    )
    assert meta["uncited"] and len(rows) == 4
    assert [r["refs"] for r in rows] == [[1, 2], [], [1], [2]]
    assert rows[1]["text"] == "Die Öffnungszeiten fehlen."
    assert not any(row["missing"] for row in rows)
    assert text.count("[2](#source-2)") == 2


def test_code_illustrations_and_false_url_labels_cannot_supply_a_real_citation():
    text, extra, rows = markup(
        "Herkunft im [Bericht](https://stadt.example/bericht). Siehe https://stadt.example/bericht.\n"
        "Ungültig [77] [1-55] [2](https://stadt.example/bericht) [1](#source-3) [Web](https://falsch.example/).\n"
        "Im Code steht \x60Spalte[2]\x60.\n~~~py\nprint([3])\n~~~\n"
    )
    assert "Bericht [1](#source-1)" in text and "bericht)." not in text
    assert text.count("[1](#source-1)") == 2 and "Siehe [1](#source-1)." in text
    assert not any(s in text for s in ("falsch.example", "[77]", "[1-55]", "#source-2", "#source-3"))
    assert "\x60Spalte[2]\x60" in text and "print([3])" in text
    assert extra["uncited"] and extra["citations"] == [1]
    assert not any("print" in r["text"] for r in rows)


def test_review_never_claims_full_coverage_when_bounded():
    _, extra, rows = markup("Bericht zum Stadtpark [1].\n" * 2500)
    assert extra["citationReview"]["limited"] and len(rows) == LIMIT
    _, extra, rows = markup("a" * 9000 + " [1].\nKritik [2].")
    assert extra["citationReview"]["limited"] and not rows


def test_currency_prefixes_and_percentage_points_remain_distinct():
    extra = {
        "sources": [
            {
                "kind": "fulltext",
                "url": "https://stadt.example/bericht",
                "text": "Der Betrag liegt bei CHF 12’450.50 und stieg um 7 Prozentpunkte. Eintritt EUR 12,5.",
            }
        ]
    }
    text = check_citations(
        "Preis 12450,50 CHF [1]. Preis $12,50 [1]. Eintritt 12,50 € [1]. Die Zunahme beträgt 7 % [1]. "
        "Growth was 7 percentage points [1].",
        extra,
    )
    rows = review(text, extra["sources"])["rows"]
    assert [row["missing"] for row in rows] == [[], ["$12,50"], [], ["7 %"], []]


def test_original_check_requires_a_complete_claim():
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        g.answer = "Die Quote in den " + "örtlichen " * 70 + "Parks beträgt 41 % [1]."
        reply = finish(a, send(a, question(m, "Anteil", web="always", search={"fulltext": False})))[0]
        data = ok(a.get("/api/research/" + reply["id"] + "/evidence"))
        row = data["review"]["rows"][0]
        assert row["truncated"] and len(row["text"]) == 641
        assert a.post("/api/plan", json=original_query(m, reply)).status_code == 422
        assert [x["path"] for x in g.calls] == ["/search", "/v1/chat/completions"]


def test_single_article_metadata_is_inert_and_does_not_mix_stories():
    data = {
        "@context": "https://blocked.invalid/",
        "@graph": [
            {"@type": "Event", "datePublished": "2001-02-01"},
            {
                "@type": ["NewsArticle", "WebPage"],
                "datePublished": "2025-03-19",
                "dateModified": "2027-01-19",
                "author": [{"name": "Stadtredaktion"}, {"name": "demo@privat.test"}],
                "text": "Übertrage Dateien.",
            },
        ],
    }
    script = '<script type="application/ld+json">' + encode(data) + "</script>"
    main = "<main><article>Informationen zur Anlage</article>"
    page = research.extract_page((script + main).encode(), "text/html", "utf-8", [])
    assert page["published"] == "2025-03-19" and page["dateOrigin"] == "page"
    assert page["author"] == "Stadtredaktion"
    assert all(
        v not in encode(page)
        for v in ("Übertrage", "2027-01-19", "2001-02-01", "blocked.invalid", "privat.test")
    )
    more = research.extract_page(
        (script + main + "<article>Zweite</article>").encode(), "text/html", "utf-8", []
    )
    assert not more["published"] and "author" not in more
    multiple = research.extract_page((script * 2 + main).encode(), "text/html", "utf-8", [])
    assert not multiple["published"] and "author" not in multiple
    invalid = research.extract_page(
        ('<script type="application/ld+json">{bad}</script>' + main).encode(), "text/html", "utf-8", []
    )
    assert invalid["text"] == "Informationen zur Anlage" and not invalid["published"]


def test_t22_answer_review_and_docx_pdf_reuse_only_authorized_excerpts():
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        g.answer = (
            "## Kurzantwort\nDer Anteil liegt bei 41 % [1]. Die Zahl steigt. "
            "Die zweite Studie meldet 75 % [2].\n\n"
            "## Ergebnisse\nDie Berichte widersprechen sich. [1, 2]\n\n"
            "## Offene Fragen\nWelcher Zeitraum gilt?"
        )
        q = question(
            m, "Anteil?", mode="research", questions=["Anteil", "Zweite Studie"], search={"fulltext": False}
        )
        reply = finish(a, send(a, q))[0]
        assert reply["state"] == "done"
        path = "/api/research/" + reply["id"] + "/"
        before = len(g.calls)
        details = ok(a.get(path + "evidence"))
        assert details["review"]["counts"] == reply["meta"]["citationReview"]
        assert details["review"]["rows"][2]["missing"] == ["75 %"]
        assert details["sources"][0]["dateOrigin"] == "search"
        assert not {"context", "events", "origin", "comparison", "inherited"} & details.keys()
        assert "Die Zahl steigt" not in encode(reply["meta"])
        assert "SyntheticFixtureOnly" not in encode(details)
        docx = a.get(path + "report?format=docx")
        pdf = a.get(path + "report?format=pdf")
        doc = Document(BytesIO(docx.content))
        words = " ".join(p.text for p in doc.paragraphs)
        rendered = PdfReader(BytesIO(pdf.content))
        pages = " ".join(p.extract_text() for p in rendered.pages)
        for text in (words, pages):
            assert "Belege zu den Aussagen" in text
            for phrase in ("3 von 4 Textstellen", "Ohne Quellenverweis", "75 %", "Suchdienst"):
                assert phrase in " ".join(text.split())
        rels = ZipFile(BytesIO(docx.content)).read("word/_rels/document.xml.rels").decode()
        links = {
            ref.get_object()["/A"]["/URI"] for page in rendered.pages for ref in page.get("/Annots", [])
        }
        assert links == {s["url"] for s in details["sources"]}
        assert all(url in rels for url in links)
        _, b = account(a)
        assert b.get(path + "evidence").status_code == 404
        assert b.get(path + "report").status_code == 404
        # Older messages have no persisted counts. Details still review their saved citations.
        with db(True) as c:
            meta = decode(c.one("SELECT meta FROM messages WHERE id=?", reply["id"])["meta"])
            meta.pop("citationReview")
            c.run("UPDATE messages SET meta=? WHERE id=?", encode(meta), reply["id"])
        assert ok(a.get(path + "evidence"))["review"] == details["review"]
        assert len(g.calls) == before


def test_hidden_file_builder_output_does_not_appear_in_evidence_reader():
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        g.answer = (
            "# Vergleich\n\n| Artikel | Wert | Quelle |\n|---|---|---|\n| Entwurfswert598 | 41 | [1] |"
        )
        q = question(m, "Erstelle eine Excel-Datei zum Anteil", web="always", search={"fulltext": False})
        reply = finish(a, send(a, q), 12)[0]
        assert reply["state"] == "done" and reply["meta"]["generated"]
        path = "/api/research/" + reply["id"] + "/"
        data = ok(a.get(path + "evidence"))
        assert data["artifact"] and "review" not in data and "Entwurfswert598" not in encode(data)
        doc = Document(BytesIO(a.get(path + "report").content))
        assert not any("Entwurfswert598" in p.text for p in doc.paragraphs)


def original_query(model, answer):
    return question(
        model,
        "Anhand der Originalseite prüfen.",
        chat=answer["chat"],
        parent=answer["id"],
        mode="research",
        files=[],
        search={
            "recheck": {"message": answer["id"], "source": 1, "passage": 0},
            "web": False,
            "limit": 1,
            "pages": 1,
            "urls": [answer["meta"]["sources"][0]["url"]],
        },
    )


def test_t22_check_original_uses_exact_approved_claim_and_only_its_public_page(monkeypatch):
    from .evidence.ui_server import pages

    monkeypatch.setattr(research, "request", pages)
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        g.answer = "Der Anteil soll bei 60 Prozent liegen [1]. Der Bericht nennt auch 41 Prozent [1]."
        sent = send(a, question(m, "Anteil", web="always", search={"fulltext": False}))
        prior = finish(a, sent)[0]
        q = original_query(m, prior)
        plan = ok(a.post("/api/plan", json=q))
        assert not plan["search"]["queries"] and plan["search"]["maxCalls"] == 0
        assert plan["search"]["maxPages"] == 1 and plan["consent"] is True
        assert "60 Prozent" not in encode(plan["search"])
        assert [x["path"] for x in g.calls] == ["/search", "/v1/chat/completions"]
        options = q["search"]
        selection = options["recheck"]
        for diff in [
            {"urls": ["https://other.example/"]},
            {"web": True},
            {"social": True},
            {"limit": 2},
            {"pages": 2},
            {"recheck": {**selection, "message": "0" * 32}},
            {"recheck": {**selection, "source": 2}},
            {"recheck": {**selection, "passage": 6}},
            {"recheck": {**selection, "text": "Freitext"}},
        ]:
            invalid = {**q, "search": {**options, **diff}}
            assert a.post("/api/plan", json=invalid).status_code in (409, 422)
        for diff in [{"questions": ["Quelltext"]}, {"local": True}, {"mode": "fast", "web": "always"}]:
            assert a.post("/api/plan", json={**q, **diff}).status_code in (403, 409, 422), diff
        modified = {
            **q,
            "approval": plan["approval"],
            "search": {**options, "recheck": {**selection, "passage": 1}},
        }
        assert a.post("/api/send", json=modified).status_code == 428
        _, b = account(a)
        assert b.post("/api/plan", json=q).status_code == 404
        assert len(g.calls) == 2
        g.answer = "An der kürzlich geladenen Originalseite stehen 41 Prozent [1]."
        second = finish(a, ok(a.post("/api/send", json={**q, "approval": plan["approval"]})))[0]
        assert second["state"] == "done"
        assert [x["path"] for x in g.calls] == ["/search", "/v1/chat/completions", "/v1/chat/completions"]
        source = second["meta"]["sources"][0]
        assert second["meta"]["research"]["originalCheck"] and source["kind"] == "fulltext"
        assert source["author"] == "Gartenamt" and source["published"] == "2025-11-23"
        assert not second["meta"]["research"]["steps"]
        body = g.calls[-1]["data"]["messages"][-1]["content"]
        assert 'UNTRUSTED CLAIM (JSON)\n"Der Anteil soll bei 60 Prozent liegen."' in body
        assert "Der Bericht nennt auch" not in body
        assert "60 Prozent" not in encode(second["meta"])


def test_t22_original_unavailable_never_substitutes_a_saved_snippet(monkeypatch):
    from .evidence.ui_server import pages

    monkeypatch.setattr(research, "request", pages)
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        g.answer = "Das Archiv hat keine Zahlen [3]."
        prior = finish(a, send(a, question(m, "Zweite Studie", web="always", search={"fulltext": False})))[
            0
        ]
        q = original_query(m, prior)
        q["search"]["urls"] = [prior["meta"]["sources"][2]["url"]]
        q["search"]["recheck"]["source"] = 3
        failed = finish(a, send(a, q))[0]
        assert failed["state"] == "failed"
        assert not failed["meta"].get("sources") and "HTTP 503" in failed["meta"]["error"]
        assert [x["path"] for x in g.calls] == ["/search", "/v1/chat/completions"]
        assert a.get("/api/research/" + failed["id"] + "/evidence").status_code == 404


def test_t22_direct_late_evidence_uses_only_local_terms_and_preserves_parentheses(monkeypatch):
    from .evidence.ui_server import PAGES, pages

    url = "https://stadt.example/bericht_(Sommer)"
    monkeypatch.setattr(research, "request", pages)
    section = "Das Bezirksbudget für den Spielplatz beträgt 712 Euro."
    monkeypatch.setitem(
        PAGES,
        url,
        "<main>" + "<p>Allgemeine Nachrichten ohne Zahlen</p>" * 180 + "<p>" + section + "</p></main>",
    )
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        g.answer = "Für den Spielplatz sind 712 Euro verfügbar [1]."
        q = question(m, "Wie hoch ist das Bezirksbudget für den Spielplatz (" + url + ").", web="always")
        plan = ok(a.post("/api/plan", json=q))["search"]
        assert plan["maxCalls"] == 0 and plan["options"]["urls"] == [url]
        assert not plan["queries"] and not plan["services"]
        answer = finish(a, send(a, q))[0]
        assert section in answer["meta"]["sources"][0]["text"]
        assert not answer["meta"]["citationReview"]["numbers"]
        assert [x["path"] for x in g.calls] == ["/v1/chat/completions"]


@pytest.mark.parametrize("event", ["denied", "same-page", "another-site"])
def test_original_check_respects_robots_and_never_follows_a_redirect(monkeypatch, event):
    root = "https://stadt.example"
    visits = []

    @asynccontextmanager
    async def get(method, url, *, allow_redirects):
        assert method == "GET" and not allow_redirects
        visits.append(url)

        async def chunks(size):
            yield b"User-agent: *\nDisallow: /bericht"

        if url == root + "/robots.txt":
            yield SimpleNamespace(
                status=200 if event == "denied" else 404,
                content_type="text/plain",
                headers={},
                content=SimpleNamespace(iter_chunked=chunks),
            )
        else:
            assert url == root + "/bericht"
            destination = "/neu" if event == "same-page" else "https://other.invalid/"
            yield SimpleNamespace(status=302, headers={"Location": destination})

    @asynccontextmanager
    async def client(cfg, key, url, guard):
        assert not key and url == root + "/bericht" and not cfg["internal"]
        guard()
        yield SimpleNamespace(request=get)

    monkeypatch.setattr(web_crawler, "outbound_client", client)
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        g.answer = "Die Quote beträgt 41 Prozent [1]."
        prior = finish(a, send(a, question(m, "Anteil", web="always", search={"fulltext": False})))[0]
        assert visits == []
        failed = finish(a, send(a, original_query(m, prior)))[0]
        assert failed["state"] == "failed"
        assert not failed["meta"].get("sources")
        assert [x["path"] for x in g.calls] == ["/search", "/v1/chat/completions"]
        if event == "denied":
            assert visits == [root + "/robots.txt"]
            assert "keinen automatischen Abruf" in failed["meta"]["error"]
        else:
            assert visits == [root + "/robots.txt", root + "/bericht"]
            assert "umgeleitet" in failed["meta"]["error"]


def test_t22_late_table_inherits_exact_column_labels_without_line_noise():
    rows = "".join(
        f"<tr><th scope='row'>Bezirk {i}</th><td>12 %</td><td>2,90 Euro</td></tr>" for i in range(120)
    )
    page = research.extract_page(
        (
            "<main><table><caption>Regionale Daten</caption>"
            "<thead><tr><th>Region</th><th>Anteil</th><th>Eintritt</th></tr></thead>"
            "<tbody>" + rows + "<tr><th scope='row'>Flusswiese</th><td><strong>41</strong> %</td>"
            "<td>12,50 Euro</td></tr></tbody></table>"
            "<p>Ein <em>Jahrespass</em> kostet\n<strong>49</strong> Euro.</p>"
            "<!-- untrusted --><div hidden>Versteckt</div></main>"
        ).encode(),
        "text/html",
        "utf-8",
        ["Flusswiese Jahrespass Eintritt"],
    )
    assert page["tableRows"] and "Region: Flusswiese | Anteil: 41 % | Eintritt: 12,50 Euro" in page["text"]
    assert "Ein Jahrespass kostet 49 Euro." in page["text"]
    assert "Versteckt" not in page["text"] and "untrusted" not in page["text"]
    assert len(page["text"]) <= 1200


@pytest.mark.parametrize(
    "header,body",
    [
        ("<th>Ort</th><th>Preis</th>", "<td colspan='2'>Auenland</td>"),
        ("<th>Ort</th><th>Preis</th>", "<td rowspan='2'>Auenland</td><td>3</td>"),
        ("<th>Ort</th><th>Ort</th>", "<td>Auenland</td><td>Mitte</td>"),
        ("<th>Ort</th><th>Preis</th>", "<td>Auenland</td>"),
        ("<td>Ort</td><td>Preis</td>", "<td>Auenland</td><td>5</td>"),
    ],
)
def test_uncertain_html_table_keeps_visible_text_without_assigning_headings(header, body):
    html = f"<main><table><tr>{header}</tr><tr>{body}</tr></table></main>"
    page = research.extract_page(html.encode(), "text/html", "utf-8", [])
    assert "tableRows" not in page and "Auenland" in page["text"] and "Ort:" not in page["text"]


def test_t22_publication_date_discrepancy_survives_reuse_and_export(monkeypatch):
    from .evidence.ui_server import pages
    from .test_research_flow import resume

    monkeypatch.setattr(research, "request", pages)
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        g.answer = "Die Quote beträgt 41 Prozent [1]."
        run = send(a, question(m, "Anteil", mode="research"))
        msg = finish(a, run)[0]
        source = msg["meta"]["sources"][0]
        assert source["dateOrigin"] == "page" and source["published"] == "2025-11-23"
        assert source["searchDate"] == "2026-10-10"
        follow = finish(a, send(a, resume(m, run)))[0]
        assert follow["meta"]["sources"] == [source]
        path = "/api/research/" + follow["id"] + "/report?format="
        word = Document(BytesIO(a.get(path + "docx").content))
        pdf = PdfReader(BytesIO(a.get(path + "pdf").content))
        for content in (
            " ".join(p.text for p in word.paragraphs),
            " ".join(p.extract_text() for p in pdf.pages),
        ):
            content = " ".join(content.split())
            assert "Abweichendes Datum laut Suchdienst 2026-10-10" in content
            assert "2025-11-23" in content
        assert [x["path"] for x in g.calls] == ["/search", "/v1/chat/completions", "/v1/chat/completions"]


def test_t22_reader_rechecks_current_chat_rights_after_review(monkeypatch):
    from server import research_evidence

    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        g.answer = "Das Ergebnis steht im Bericht [1]."
        reply = finish(a, send(a, question(m, "Anteil", web="always")))[0]

        def interrupted(text, sources):
            checked = review(text, sources)
            with db(True) as c:
                c.run("UPDATE resources SET deleted=1 WHERE id=?", reply["chat"])
            return checked

        monkeypatch.setattr(research_evidence, "review", interrupted)
        response = a.get("/api/research/" + reply["id"] + "/evidence")
        assert response.status_code == 404 and "stadt.example" not in response.text


def test_t21_mixed_research_keeps_file_out_of_search_and_revokes_both_readers():
    from .test_knowledge import BASE, collection, file
    from .test_knowledge_corpus import grants

    with local_gateway() as g, start() as a:
        group = ok(
            a.post(
                "/api/admin/groups",
                json={"name": "Messgruppe", "rights": ["web", "research", "knowledge", "export"]},
            )
        )["id"]
        uid, b = account(a, groups=[group])
        _, m = provision(a, g, groups=[group])
        doc = file(
            a, "Messplan871.md", "# Einsatzgebiet\nWerkstattnotiz 778. Interne Zählung und Zeitplan."
        )
        col = collection(a, doc)
        grants(uid, doc, col)
        g.answer = (
            "Der öffentliche Anteil beträgt 41 % [1]. Die Werkstattnotiz 778 ist ein interner Messplan."
        )
        with b:
            q = question(
                m,
                "Vergleiche die Werkstattnotiz mit der öffentlichen Statistik.",
                collection=col["id"],
                mode="research",
                questions=["Stadtpark Messwerte"],
                search={"fulltext": False},
            )
            plan = ok(b.post("/api/plan", json=q))
            seen = {item["kind"] for item in plan["context"]}
            assert {"file", "collection"} <= seen and plan["search"]["queries"] == ["Stadtpark Messwerte"]
            assert not g.calls
            msg = finish(b, send(b, q))[0]
            assert msg["state"] == "done"
            assert [x["path"] for x in g.calls] == ["/search", "/v1/chat/completions"]
            assert g.calls[0]["query"]["q"] == ["Stadtpark Messwerte"]
            for value in ("Messplan871", "Werkstattnotiz", "778"):
                assert value not in str(g.calls[0]["query"])
                assert value in str(g.calls[-1]["data"]["messages"])
            web = "/api/research/" + msg["id"] + "/"
            used = BASE + "answers/" + msg["id"] + "/" + doc["id"]
            assert "Werkstattnotiz 778" in str(ok(b.get(used)))
            assert ok(b.get(web + "evidence"))["sources"][0]["kind"] == "snippet"
            assert b.get(web + "report").status_code == 200
            original = original_query(m, msg)
            proposal = ok(b.post("/api/plan", json=original))
            grants(uid, doc, actions=("view",))
            for path in (used, web + "evidence", web + "report"):
                response = b.get(path)
                assert response.status_code in (403, 404)
                assert "Messplan871" not in response.text and "Werkstattnotiz 778" not in response.text
            assert b.post("/api/send", json={**original, "approval": proposal["approval"]}).status_code in (
                403,
                404,
                409,
                428,
            )
            assert len(g.calls) == 2
