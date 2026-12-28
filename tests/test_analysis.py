"""Fixed-operation analysis, typed joins, verifiable exports and permission checks."""

from io import BytesIO

import openpyxl
import pytest
from docx import Document

from server import analysis
from server.db import db
from server.policy import grant, resource

from .helpers import account, ok, start


def upload(a, content, name="Daten.csv", **params):
    return ok(a.post("/api/files", files={"file": (name, content.encode())}, data=params))


def src(item, **params):
    return {"id": item["id"], "rev": item["rev"], **params}


def result(a, plan, offset=0):
    return ok(a.post("/api/analysis/run", json={"plan": plan, "offset": offset}))


def save(a, plan, preview, format="xlsx", name="Auswertung"):
    body = {"plan": plan, "signature": preview["signature"], "name": name, "format": format}
    return ok(a.post("/api/analysis/save", json=body))


def download(a, f):
    response = a.get("/api/files/" + f["id"] + "/download")
    assert response.status_code == 200
    return BytesIO(response.content)


def test_typed_join_calculation_filter_dedup_and_both_exports():
    a = start()
    left = upload(
        a,
        "Ort;Produkt;Menge\n Nord ;001;2\nNord;001;2\nNord;002;5\nSüd;003;8\nSüd;004;1\nWest;005;leer\nSumme;;16\n",
    )
    right = upload(a, "Nummer;Preis\n001;1.250,50 €\n002;49,80 €\n003;10,00 €\n005;25,00 €", "Preise.csv")
    info = ok(a.post("/api/analysis/inspect", json=src(left)))
    assert info["columns"][1]["type"] == "text" and info["columns"][2]["type"] == "mixed"
    plan = {
        "source": src(left),
        "join": {"source": src(right), "left": "B", "right": "A", "how": "inner"},
        "unique": True,
        "calculation": {"left": "C", "op": "*", "right": "R.B", "label": "Gesamtwert"},
        "filters": [{"column": "C", "op": "ge", "value": "2"}],
        "group": "A",
        "metric": "result",
        "aggregate": "sum",
        "order": "desc",
    }
    summary = result(a, plan)
    counts = summary["counts"]
    assert summary["total"] == 2830
    assert summary["groups"] == [
        {"label": "Nord", "count": 2, "value": 2750},
        {"label": "Süd", "count": 1, "value": 80},
    ]
    assert counts["input"] == 7 and counts["cleaned"] == counts["used"] == 3
    assert counts["duplicates"] == counts["join"] == counts["totals"] == counts["filtered"] == 1
    assert counts["excluded"] == 4 and counts["calculationErrors"] == 1
    assert summary["rows"][0]["right"] == 2
    assert "Gesamtwert" in str(summary["trace"]) and "Preis" in str(summary["trace"])
    f = save(a, plan, summary)
    assert f["meta"]["origin"] == "analysis" and f["rev"] == 1
    book = openpyxl.load_workbook(download(a, f))
    assert book.sheetnames == ["Auswertung", "Daten", "Rechenweg"]
    assert book["Auswertung"]["B2"].value == 2750 and len(book["Auswertung"]._charts) == 1
    assert book["Daten"]["D2"].value == "001"
    assert book["Daten"]["H2"].value == "=E2*G2"
    assert openpyxl.load_workbook(download(a, f), data_only=True)["Daten"]["H2"].value == 2501
    report = save(a, plan, summary, "docx")
    doc = Document(download(a, report))
    assert doc.tables[0].cell(1, 1).text == "Nord" and doc.tables[0].cell(1, 2).text == "2750"
    assert len(doc.inline_shapes) == 1 and "2830" in " ".join(p.text for p in doc.paragraphs)
    assert ok(a.get("/api/files/" + left["id"] + "/view"))["file"]["rev"] == 1
    assert ok(a.get("/api/files/" + right["id"] + "/view"))["file"]["rev"] == 1


def test_native_excel_formulas_recalculate_but_total_row_excluded():
    a = start()
    f = ok(a.post("/api/files/new", json={"name": "Kosten.xlsx", "example": True}))
    info = ok(a.post("/api/analysis/inspect", json=src(f)))
    assert info["sheets"] == ["Planung", "Bericht"] and info["columns"][3]["type"] == "number"
    plan = {
        "source": src(f, sheet="Planung"),
        "group": "A",
        "metric": "D",
        "aggregate": "sum",
        "chart": "pie",
    }
    summary = result(a, plan)
    assert (
        summary["total"] == 3300
        and summary["counts"]["totals"] == 1
        and summary["groups"][0]["value"] == 2400
    )
    out = save(a, plan, summary)
    assert isinstance(
        openpyxl.load_workbook(download(a, out))["Auswertung"]._charts[0], openpyxl.chart.PieChart
    )
    assert result(a, {**plan, "excludeTotals": False})["total"] == 6600
    assert (
        result(a, {"source": src(f, sheet="Bericht", labels=False), "metric": "B", "aggregate": "max"})[
            "total"
        ]
        == 3300
    )


def test_csv_expression_strings_remain_inert_and_excluded_values_visible():
    a = start()
    f = upload(a, "Name;Gewicht;Teiler\n=1+1;10;0\n+100;7;2\n@Zeile;9;3\n-abc;;2\n;8;2\n")
    plan = {
        "source": src(f),
        "metric": "result",
        "aggregate": "avg",
        "calculation": {"left": "B", "op": "/", "right": "C"},
        "dropMissing": ["A"],
    }
    summary = result(a, plan)
    assert summary["total"] == 3.25 and summary["counts"]["invalid"] == 2
    assert summary["counts"]["used"] == 2 and summary["counts"]["missing"] == 1
    assert summary["counts"]["calculationErrors"] == 2
    out = save(a, plan, summary)
    book = openpyxl.load_workbook(download(a, out))
    assert book["Daten"]["B2"].value == "=1+1" and book["Daten"]["B2"].data_type == "s"
    assert book["Daten"]["E2"].value is None and book["Daten"]["E3"].value == "=C3/D3"
    assert a.post("/api/analysis/run", json={"plan": {**plan, "code": "print(1)"}}).status_code == 422
    assert (
        a.post(
            "/api/analysis/run", json={"plan": {**plan, "calculation": {"op": "eval", "left": "A"}}}
        ).status_code
        == 422
    )


@pytest.mark.parametrize(
    ("aggregate", "expected"),
    [("sum", 10), ("avg", 2.5), ("median", 1.5), ("min", -1), ("max", 8), ("count", 4)],
)
def test_metrics_tsv_date_and_number_format(aggregate, expected):
    a = start()
    f = upload(
        a,
        "Notiz\nDatum\tWert\tAktiv\n2026-01-03\t-1\ttrue\n2026-01-04\t1.5\tfalse\n2026-02-01\t150%\tfalse\n2026-02-02\t8\ttrue\n",
        "Werte.tsv",
    )
    ref = src(f, header=2, decimal=".")
    info = ok(a.post("/api/analysis/inspect", json=ref))
    assert [c["type"] for c in info["columns"]] == ["date", "number", "boolean"]
    assert result(a, {"source": ref, "metric": "B", "aggregate": aggregate})["total"] == expected
    plan = {"source": ref, "metric": "B", "aggregate": "sum", "group": "A", "chart": "pie"}
    assert a.post("/api/analysis/run", json={"plan": plan}).status_code == 422


def test_inner_left_missing_casefold_and_duplicate_key():
    a = start()
    left = upload(a, "Ref;Ort\na;Nord\n;Mitte\nb;West\n")
    other = upload(a, "Code;Preis\nA;10\nC;20\n", "Andere.csv")
    join = {"source": src(other), "left": "A", "right": "A", "fold": True}
    plan = {"source": src(left), "join": join}
    assert result(a, plan)["counts"]["unmatched"] == 2
    assert result(a, {**plan, "join": {**join, "how": "inner"}})["counts"]["used"] == 1
    duplicates = upload(a, "Code;Preis\nA;10\na;25\n", "Doppelt.csv")
    plan["join"] = {**join, "source": src(duplicates)}
    request = a.post("/api/analysis/run", json={"plan": plan})
    assert request.status_code == 422 and "Zeile 3" in request.text


def test_rights_checked_on_preview_rechecked_before_save_and_local_retained():
    a = start()
    uid, b = account(a)
    f = upload(a, "Produkt;Wert\nA;2\nB;4", local="true")
    plan = {"source": src(f), "metric": "B", "aggregate": "sum", "local": False}
    assert not ok(b.get("/api/analysis/files"))
    assert b.post("/api/analysis/inspect", json=src(f)).status_code == 404
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["use"])
    preview = result(b, plan)
    assert not preview["canSave"]
    body = {"plan": plan, "signature": preview["signature"], "format": "xlsx", "name": "Auswertung"}
    assert b.post("/api/analysis/save", json=body).status_code == 404
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["use", "download"])
    preview = result(b, plan)
    assert preview["canSave"]
    assert save(b, plan, preview)["local"]
    body["signature"] = preview["signature"]
    assert a.post("/api/analysis/save", json=body).status_code == 409
    assert (
        b.post("/api/analysis/save", json={**body, "plan": {**plan, "aggregate": "max"}}).status_code == 409
    )
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, [])
    assert b.post("/api/analysis/save", json=body).status_code == 404


def test_project_boundaries_temporary_expiry_pagination_and_version_guard():
    a = start()
    project = ok(a.post("/api/items", json={"kind": "project", "name": "Intern", "local": True}))
    f = upload(
        a, "Spalte;Menge\n" + "\n".join(f"Gruppe {i};{i}" for i in range(110)), project=project["id"]
    )
    other = upload(a, "Spalte;Ort\nA;West", temporary="true")
    wrong = {"source": src(f), "join": {"left": "A", "right": "A", "source": src(other)}}
    assert a.post("/api/analysis/run", json={"plan": wrong}).status_code == 403
    plan = {"source": src(f), "group": "A", "metric": "B", "aggregate": "sum", "chart": "line"}
    preview = result(a, plan)
    second = result(a, plan, 50)
    assert (
        len(preview["rows"]) == 50
        and second["rows"][0]["row"] == 52
        and preview["signature"] == second["signature"]
    )
    out = save(a, plan, preview)
    assert out["project"] == project["id"] and out["local"]
    temporary = {"source": src(other)}
    file = save(a, temporary, result(a, temporary))
    assert file["expires"] <= other["expires"]
    with db(True) as c:
        c.run("UPDATE resources SET rev=rev+1 WHERE id=?", f["id"])
    body = {"plan": plan, "signature": preview["signature"], "name": "Alte Vorschau", "format": "docx"}
    assert a.post("/api/analysis/save", json=body).status_code == 409


def test_access_revoked_while_building_report(monkeypatch):
    from server import analysis_export

    a = start()
    uid, b = account(a)
    f = upload(a, "Name;Preis\nGehäuse;5")
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["use", "download"])
    plan = {"source": src(f)}
    preview = result(b, plan)
    original = analysis_export.build

    def revoked(*args):
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, [])
        return original(*args)

    monkeypatch.setattr(analysis_export, "build", revoked)
    body = {"plan": plan, "signature": preview["signature"], "name": "Auswertung", "format": "docx"}
    assert b.post("/api/analysis/save", json=body).status_code == 404
    assert not ok(b.get("/api/analysis/files"))


def test_numeric_guard_and_limits():
    assert analysis.number("1.234,56 €", ",") == analysis.number("1,234.56", ".")
    assert analysis.number("1.2.3", ",") is None
    assert analysis.number(True, ",") is None
    assert analysis.number(float("inf"), ",") is None
    a = start()
    f = upload(a, "Gruppe;Anzahl\n" + "\n".join(f"{i};1" for i in range(1001)))
    plan = {"source": src(f), "group": "A", "aggregate": "count"}
    assert a.post("/api/analysis/run", json={"plan": plan}).status_code == 413
    assert a.post("/api/analysis/inspect", json=src(f, sheet="Unbekannt")).status_code == 404
