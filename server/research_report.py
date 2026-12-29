"""Build reports from persisted retrieval metadata. No document can initiate a fetch."""

import re
from datetime import UTC, datetime
from io import BytesIO
from xml.sax.saxutils import escape, quoteattr

from docx import Document
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt
from fastapi import Response
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph, SimpleDocTemplate

from .db import check
from .research import Search, public_url
from .research_evidence import CITATION, excerpt, lines, prose, review
from .research_flow import quality, timestamp

DATE_ORIGIN = {"page": "Originalseite", "search": "Suchdienst", "post": "Beitrag"}
KIND = {
    "snippet": "Suchauszug",
    "fulltext": "Volltextauszug",
    "social": "Öffentlicher Beitrag · Meinung",
    "connector": "Konnektor",
}
MIME = {
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pdf": "application/pdf",
}


def clean(value):
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", str(value))


def fragments(line, urls):
    start = 0
    for hit in CITATION.finditer(line):
        index = int(hit.group(1))
        if hit.start() > start:
            yield clean(line[start : hit.start()]), ""
        yield f"[{index}]", urls.get(index, "")
        start = hit.end()
    if start < len(line):
        yield clean(line[start:]), ""


def checks(text, sources, urls):
    """Keep warnings tied to the exact claim and the same links as the source list."""
    data = review(text, sources)
    stats = data["counts"]
    if not stats["total"] and not stats["limited"]:
        return
    yield "heading", [("Belege zu den Aussagen", "")]
    yield (
        "body",
        [
            (
                (
                    f"{stats['total'] - stats['unlinked']} von {stats['total']} Textstellen mit Quellenverweis · "
                    f"{stats['numbers']} mit fehlenden Zahlen im Auszug · {stats['snippet']} nur mit Suchauszug"
                ),
                "",
            )
        ],
    )
    yield (
        "note",
        [
            (
                (
                    "Der Textabgleich erkennt Verweise und wörtliche Zahlen. Er prüft weder die Richtigkeit "
                    "einer Aussage noch Ergebnisse eigener Berechnungen oder Inhalte anderer Dateien."
                ),
                "",
            )
        ],
    )
    if stats["limited"]:
        yield "note", [("Die Prüfung umfasst nur einen Teil der Antwort.", "")]
    attention = [row for row in data["rows"] if not row["refs"] or row["missing"] or row["opinionOnly"]]
    for row in attention[:12]:
        if row["missing"]:
            label = "In den zitierten Auszügen fehlt " + ", ".join(row["missing"])
        elif row["opinionOnly"]:
            label = "Nur durch einen Meinungsbeitrag belegt"
        else:
            label = "Ohne Quellenverweis"
        runs = [(clean(label + " · " + row["text"]), "")]
        runs.extend((f" [{n}]", urls.get(n, "")) for n in row["refs"])
        yield "body", runs
    if len(attention) > 12:
        yield "note", [(f"{len(attention) - 12} weitere Hinweise in der Quellenansicht.", "")]


def sections(text, packet, state):
    urls = {}
    for i, source in enumerate(packet["sources"], 1):
        if source.get("url"):
            urls[i] = public_url(source["url"], Search())[0]
    yield "title", [("Recherchebericht", "")]
    if state != "done":
        yield "note", [("Zwischenstand · Die Auswertung wurde noch nicht abgeschlossen.", "")]
    flow = packet.get("research", {})
    if flow.get("originalCheck"):
        yield "note", [("Die Originalseite wurde zur Prüfung einer früheren Aussage neu abgerufen.", "")]
    if flow.get("status") == "partial":
        yield (
            "note",
            [
                (
                    "Vorzeitig ausgewertet · Es wurden nur die bis dahin verfügbaren Belege berücksichtigt.",
                    "",
                )
            ],
        )
    elif flow.get("status") == "timeout":
        yield "note", [("Zeitlimit erreicht · Der Plan wurde nicht vollständig abgearbeitet.", "")]
    if text:
        yield "note", [("Modellschlussfolgerung · Bitte prüfe die Aussagen anhand der Belege.", "")]
    if packet.get("uncited"):
        yield "note", [("Nicht alle Aussagen sind durch gültige Verweise belegt.", "")]
    for line, active in lines(text):
        if line.strip():
            line = line.rstrip("\r\n")
            if not active:
                yield "body", [(clean(line), "")]
                continue
            heading = bool(re.match(r"^#{1,6}\s+", line))
            runs = []
            for part, linked in prose(re.sub(r"^#{1,6}\s+", "", line)):
                if linked:
                    runs.extend(fragments(part.replace("**", ""), urls))
                else:
                    runs.append((clean(part), ""))
            yield "heading" if heading else "body", runs
    if text and state == "done" and not packet.get("artifact"):
        yield from checks(text, packet["sources"], urls)
    stats = quality(packet["sources"])
    if stats["domains"] or flow:
        yield "heading", [("Prüfstand der Quellen", "")]
    if stats["domains"]:
        description = (
            f"Webseiten aus {stats['domains']} Domains · {stats['originals']} Volltextauszüge · "
            f"{stats['snippets']} Suchauszüge · {stats['undated']} ohne Veröffentlichungsdatum"
        )
        yield "body", [(description, "")]
    if flow:
        steps = flow.get("steps", [])
        runs = sum(s["status"] in ("done", "empty", "failed") for s in steps)
        skipped = sum(s["status"] == "skipped" for s in steps)
        progress = (
            f"Suchläufe abgeschlossen {runs}/{len(steps)} · abgewählt {skipped} · "
            f"Seitenabrufe {flow['pages']}/{flow['pageLimit']} · "
            f"übernommene Belege {flow['reused']} · Dubletten {flow['duplicates']}"
        )
        yield "note", [(progress, "")]
        if flow.get("undatedRejected"):
            yield "note", [(f"Ohne überprüfbares Datum verworfen · {flow['undatedRejected']}", "")]
    if packet.get("conflicts"):
        yield "heading", [("Mögliche Widersprüche", "")]
        for item in packet["conflicts"]:
            yield "body", [(clean(item), "")]
    if packet.get("failed"):
        yield "heading", [("Offene Prüfungen", "")]
        for item in packet["failed"]:
            yield "body", [(clean(item["origin"]) + " · " + clean(item["reason"]), "")]
    yield "heading", [("Quellenverzeichnis", "")]
    for i, source in enumerate(packet["sources"], 1):
        url = urls.get(i, "")
        yield "source", [(f"[{i}] " + clean(source["title"]), url)]
        fetched = source.get("fetched")
        at = datetime.fromtimestamp(fetched / 1000, UTC).strftime("%d.%m.%Y %H:%M UTC") if fetched else None
        parts = [
            source["origin"],
            KIND.get(source.get("kind"), "Quellenverweis"),
            source.get("author"),
            source.get("published")
            if timestamp(source.get("published")) is not None
            else "ohne bekanntes Veröffentlichungsdatum"
            if source.get("kind") != "connector"
            else None,
            DATE_ORIGIN.get(source.get("dateOrigin")),
            "Abweichendes Datum laut Suchdienst " + source["searchDate"]
            if timestamp(source.get("searchDate")) is not None
            else None,
            "Abruf " + at if at else None,
            "Tabellen auf der Seite mit wiederholten Spaltennamen" if source.get("tableRows") else None,
            "Übernommener Beleg · kein neuer Abruf" if i <= flow.get("reused", 0) else None,
            "Im Bericht zitiert" if i in packet.get("citations", []) else None,
        ]
        yield "note", [(" · ".join(clean(x) for x in parts if x), "")]
        yield "body", [(clean(excerpt(source)) or "Kein Textauszug verfügbar.", "")]
        if url:
            yield "url", [(url, url)]


def word(paragraphs, output):
    doc = Document()
    doc.core_properties.title = "Recherchebericht"
    doc.core_properties.author = "Chatbob"
    doc.styles["Normal"].font.name = "Calibri"
    doc.styles["Normal"].font.size = Pt(11)
    styles = {"title": "Title", "heading": "Heading 1", "source": "Heading 2"}
    for kind, runs in paragraphs:
        par = doc.add_paragraph(style=styles.get(kind, "Normal"))
        for text, url in runs:
            run = par.add_run(text)
            if kind in ("url", "note"):
                run.font.size = Pt(9)
            if url:
                link = OxmlElement("w:hyperlink")
                link.set(qn("r:id"), par.part.relate_to(url, RT.HYPERLINK, is_external=True))
                run.underline = True
                link.append(run._r)
                par._p.append(link)
    doc.save(output)


def pdf(paragraphs, output):
    doc = SimpleDocTemplate(
        output,
        pagesize=A4,
        title="Recherchebericht",
        author="Chatbob",
        leftMargin=50,
        rightMargin=50,
        topMargin=46,
        bottomMargin=50,
    )

    def footer(canvas, document):
        canvas.setFont("Helvetica", 9)
        canvas.setFillColor(colors.HexColor("#405056"))
        canvas.drawString(50, 26, "Chatbob  /  Recherchebericht")
        canvas.drawRightString(A4[0] - 50, 26, str(document.page))

    flow = []
    for kind, runs in paragraphs:
        header = kind in ("title", "heading", "source")
        size = {"title": 23, "heading": 16, "source": 12, "note": 9, "url": 9}.get(kind, 11)
        style = ParagraphStyle(
            kind,
            fontName="Helvetica-Bold" if header else "Helvetica",
            fontSize=size,
            leading=size * 1.35,
            spaceAfter=8,
            spaceBefore=6 if header else 0,
            alignment=TA_LEFT,
            textColor=colors.HexColor("#405056" if kind == "note" else "#16282b"),
            splitLongWords=True,
        )
        text = "".join(
            '<link color="#006457" href=' + quoteattr(url) + ">" + escape(s) + "</link>"
            if url
            else escape(s)
            for s, url in runs
        )
        flow.append(Paragraph(text, style))
    doc.build(flow, onFirstPage=footer, onLaterPages=footer)


def render(format, text, packet, state):
    check(
        len(text) <= 180_000 and len(text.splitlines()) <= 5000, "Bericht für Dokumentexport zu lang", 413
    )
    output = BytesIO()
    (word if format == "docx" else pdf)(sections(text, packet, state), output)
    return Response(
        content=output.getvalue(),
        media_type=MIME[format],
        headers={"Content-Disposition": f'attachment; filename="Chatbob-Recherche.{format}"'},
    )
