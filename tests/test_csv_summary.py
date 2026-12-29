"""Independent text/Office round-trips of a filtered spreadsheet and its summary."""

from datetime import datetime
from io import BytesIO

import openpyxl
import pytest

from server import csv_summary
from server.db import db
from server.policy import grant, resource

from .helpers import account, ok, start
from .test_csv_import import FILES, get, rows, submit
from .test_documents import change

RAW = (
    "Nummer;Region;Betrag;Aktiv;Datum;Anmerkung\r\n"
    '001;Nord;1.234,56;wahr;26.12.2026;"Müller; ""Süd""\nZeile 2"\r\n'
    "002;Nord;-1.000,00;falsch;2026-03-15;=2+2\r\n"
    "003;Süd;15,44;true;2026-12-01;  +SUM(A1)\r\n"
    "004;Nord;ungeprüft;false;;@Text\r\n"
).encode("cp1252")
SPEC = {"rev": 1, "aggregate": "sum", "metric": "C", "group": "B"}


def setup_sheet(a):
    plan = ok(submit(a, RAW, {"infer": {"C": "number"}}))
    assert plan["columns"][2]["firstMismatch"] == 5
    assert (plan["mismatches"], plan["expressions"]) == (1, 3)
    item = ok(submit(a, RAW, plan["options"], endpoint=FILES))
    return item, FILES + "/" + item["id"] + "/csv/summary"


def save(a, endpoint, spec, review, format, **kwargs):
    r = a.post(endpoint, json={**spec, "format": format, "ifMatch": review["proof"], **kwargs})
    assert r.status_code == 200, r.text[:300]
    assert "attachment" in r.headers["content-disposition"]
    return r.content


def test_typed_totals_exclusions_and_chart_with_live_value_references():
    a = start()
    item, url = setup_sheet(a)
    report = ok(a.post(url, json=SPEC))
    assert report["selected"] == 4 and report["used"] == 3 and report["canPie"]
    assert report["skipped"] == {"text": 1} and report["examples"] == ["C5"]
    assert report["total"] == "250"
    assert report["points"] == [
        {"name": "Nord", "count": 2, "exact": "234.56"},
        {"name": "Süd", "count": 1, "exact": "15.44"},
    ]
    for stat, total in [
        ("min", "-1000"),
        ("max", "1234.56"),
        ("avg", "83.3333333333333"),
        ("median", "15.44"),
        ("count", "4"),
    ]:
        result = ok(a.post(url, json={**SPEC, "aggregate": stat}))
        assert result["total"] == total
    for fmt, delimiter in [("csv", ";"), ("tsv", "\t")]:
        raw = save(a, url, SPEC, report, fmt)
        assert raw.startswith(b"\xef\xbb\xbf")
        assert rows(raw, delimiter) == [
            ["Region", "Summe · Betrag", "Einträge"],
            ["Nord", "234,56", "2"],
            ["Süd", "15,44", "1"],
        ]
    for chart in ("bar", "line", "pie"):
        result = save(a, url, SPEC, report, "xlsx", chart=chart)
        sheet = openpyxl.load_workbook(BytesIO(result)).active
        assert sheet.title == "Auswertung"
        assert sheet.freeze_panes == "A2" and sheet.auto_filter.ref == "A1:C3"
        assert list(sheet.values)[1:] == [("Nord", 234.56, 2), ("Süd", 15.44, 1)]
        assert len(sheet._charts) == 1
        series = sheet._charts[0]
        assert type(series).__name__ == chart.title() + "Chart"
        if chart == "pie":
            assert series.legend and series.dataLabels.showPercent
        assert series.series[0].val.numRef.f == "'Auswertung'!$B$2:$B$3"
    assert get(a, item) == RAW
    with db() as c:
        assert c.one("SELECT count(*) AS n FROM versions")["n"] == 1


def test_export_filtered_records_keeps_exact_strings_formula_literals_and_cell_types():
    a = start()
    _, url = setup_sheet(a)
    spec = {**SPEC, "rows": [2, 3, 5]}
    review = ok(a.post(url, json=spec))
    assert (review["total"], review["selected"], review["used"]) == ("234.56", 3, 2)
    for fmt, delimiter in [("csv", ";"), ("tsv", "\t")]:
        raw = save(a, url, spec, review, fmt, output="rows")
        records = rows(raw, delimiter)
        assert [x[0] for x in records] == ["Nummer", "001", "002", "004"]
        assert records[1][-1] == 'Müller; "Süd"\nZeile 2'
        assert records[2][-1] == "'=2+2" and records[2][2] == "-1.000,00"
        assert records[3][-1] == "'@Text"
    raw = save(a, url, spec, review, "xlsx", output="rows")
    sheet = openpyxl.load_workbook(BytesIO(raw)).active
    assert list(sheet.values)[1] == (
        "001",
        "Nord",
        1234.56,
        True,
        datetime(2026, 12, 26),
        'Müller; "Süd"\nZeile 2',
    )
    assert sheet["F3"].value == "=2+2" and sheet["F3"].data_type == "s"
    assert sheet["C3"].value == -1000 and sheet["C3"].number_format == "#,##0.00"
    assert sheet["F2"].alignment.wrap_text
    assert sheet.freeze_panes == "A2" and sheet.auto_filter.ref == "A1:F4" and not sheet._charts
    assert sheet["C4"].data_type == "s"
    assert not any(c.data_type == "f" for row in sheet for c in row)


def test_headerless_tsv_and_lexical_ids_conservative_date_boolean_numeric_types():
    a = start()
    raw = "001\t2.10\t2026-12-16\n002\t−1,001.90\t2026-12-17\n003\ttrue\t2026-12-18\n004\t\t".encode()
    file = ok(
        submit(a, raw, {"headers": False, "decimal": ".", "infer": {"A": "text"}}, "Werte.tsv", FILES)
    )
    url = FILES + "/" + file["id"] + "/csv/summary"
    spec = {**SPEC, "group": "A", "metric": "B"}
    report = ok(a.post(url, json=spec))
    assert report["total"] == "-999.8" and not report["canPie"]
    assert report["skipped"] == {"boolean": 1, "empty": 1}
    assert [pt["name"] for pt in report["points"]] == ["001", "002"]
    assert (
        a.post(url, json={**spec, "ifMatch": report["proof"], "format": "xlsx", "chart": "pie"}).status_code
        == 422
    )
    raw = save(a, url, spec, report, "xlsx", output="rows")
    sheet = openpyxl.load_workbook(BytesIO(raw)).active
    assert sheet.freeze_panes is None and not sheet.auto_filter.ref and sheet["A1"].value == "001"
    assert sheet["B1"].value == 2.1 and sheet["B2"].value == -1001.9 and sheet["B3"].value is True
    assert ok(a.post(url, json={**spec, "metric": "A"}))["skipped"] == {"text": 4}
    date = ok(a.post(url, json={**spec, "metric": "C"}))
    assert date["skipped"] == {"date": 3, "empty": 1} and date["total"] is None
    assert ok(a.post(url, json={"rev": 1}))["total"] == "4"


def test_row_limits_and_proof_bind_the_selection_and_the_revision():
    a = start()
    item, url = setup_sheet(a)
    proof = ok(a.post(url, json=SPEC))["proof"]
    for bad in [
        {"rows": [2, 2]},
        {"rows": [1, 2]},
        {"rows": [5, 3]},
        {"rows": [6]},
        {"rows": [True]},
        {"metric": "AB"},
        {"group": "B1"},
        {"metric": ""},
        {"rev": True},
    ]:
        assert a.post(url, json={**SPEC, **bad}).status_code == 422
    for mutate in [{"rows": [2, 3]}, {"metric": "B"}, {"aggregate": "count"}, {"ifMatch": None}]:
        assert a.post(url, json={**SPEC, "ifMatch": proof, "format": "csv", **mutate}).status_code == 409
    ok(change(a, item, [{"target": "Daten!C4", "value": "16,44"}]))
    assert a.post(url, json={**SPEC, "rev": 2, "format": "csv", "ifMatch": proof}).status_code == 409
    assert ok(a.post(url, json=SPEC))["total"] == "250"
    assert ok(a.post(url, json={**SPEC, "rev": 2}))["total"] == "251"


def test_use_office_download_and_grant_revocation_are_rechecked(monkeypatch):
    a = start()
    item, url = setup_sheet(a)
    uid, b = account(a)

    def share(*actions):
        with db(True) as c:
            grant(c, resource(c, item["id"]), "user", uid, list(actions))

    assert b.post(url, json=SPEC).status_code == 404
    share("view", "download")
    assert b.post(url, json=SPEC).status_code == 404
    share("view", "use")
    report = ok(b.post(url, json=SPEC))
    assert report["canDownload"] is False
    assert b.post(url, json={**SPEC, "format": "csv", "ifMatch": report["proof"]}).status_code == 404
    share("view", "use", "download")
    review = ok(b.post(url, json=SPEC))
    assert review["canDownload"] is True
    assert (
        b.post(
            url, json={**SPEC, "format": "csv", "ifMatch": ok(a.post(url, json=SPEC))["proof"]}
        ).status_code
        == 409
    )
    export = csv_summary.export

    def revoked(*args):
        data = export(*args)
        share("view", "download")
        return data

    monkeypatch.setattr(csv_summary, "export", revoked)
    assert b.post(url, json={**SPEC, "format": "xlsx", "ifMatch": review["proof"]}).status_code == 404


@pytest.mark.parametrize(
    ("order", "ids"), [("asc", ["z", "b", "a", "leer"]), ("desc", ["a", "b", "z", "leer"])]
)
def test_sort_single_cell_uses_entire_rows_and_fixed_header_with_blanks_last(order, ids):
    a = start()
    raw = b"Name|Betrag\nleer|\na|12,5\nz|-1.234,00\nb|2,00"
    item = ok(submit(a, raw, endpoint=FILES))
    view = ok(a.get(FILES + "/" + item["id"] + "/view"))["view"]
    assert view["options"]["delimiter"] == "|"
    assert view["sheets"][0]["filter"] == "A1:B5"
    ok(change(a, item, [{"target": "Daten!B3", "op": "sort", "value": order}]))
    actual = rows(get(a, item, "csv"), "|")
    assert [record[0] for record in actual] == ["Name", *ids]
    assert ["z", "-1.234,00"] in actual


def test_decimal_only_rows_exact_small_amounts_and_precision_limit_in_xlsx():
    a = start()
    opts = {"headers": False, "decimal": ","}
    sample = b"1,20;2,56;7,38\n2,10;2,56;1,02\n"
    plan = ok(submit(a, sample, opts))
    assert plan["options"]["delimiter"] == ";" and plan["width"] == 3
    raw = b"Betrag;Ort\n999999999999999;A\n0,00000000000001;B\n"
    item = ok(submit(a, raw, endpoint=FILES))
    endpoint = FILES + "/" + item["id"] + "/csv/summary"
    spec = {"rev": 1, "aggregate": "sum", "metric": "A"}
    report = ok(a.post(endpoint, json=spec))
    assert report["total"] == "999999999999999.00000000000001"
    assert rows(save(a, endpoint, spec, report, "csv"), ";")[1][1] == "999999999999999,00000000000001"
    result = a.post(endpoint, json={**spec, "format": "xlsx", "ifMatch": report["proof"]})
    assert result.status_code == 422 and "Genauigkeit" in result.text


def test_single_category_chart_and_unsafe_group_labels_are_inert():
    a = start()
    raw = b"Ort;Wert\n=1+1;2\n=1+1;3\n"
    item = ok(submit(a, raw, endpoint=FILES))
    endpoint = FILES + "/" + item["id"] + "/csv/summary"
    spec = {"rev": 1, "aggregate": "sum", "metric": "B", "group": "A"}
    report = ok(a.post(endpoint, json=spec))
    assert report["total"] == "5"
    assert rows(save(a, endpoint, spec, report, "tsv"), "\t")[1] == ["'=1+1", "5", "2"]
    sheet = openpyxl.load_workbook(BytesIO(save(a, endpoint, spec, report, "xlsx"))).active
    assert sheet["A2"].value == "=1+1" and sheet["A2"].data_type == "s"
    assert sheet["B2"].value == 5 and len(sheet._charts) == 1


def test_group_limits_and_empty_selection_are_explicit():
    a = start()
    raw = ("ID;Betrag\n" + "".join(f"{n};{n}\n" for n in range(1001))).encode()
    item = ok(submit(a, raw, endpoint=FILES))
    endpoint = FILES + "/" + item["id"] + "/csv/summary"
    spec = {"rev": 1, "aggregate": "sum", "metric": "B", "group": "A"}
    assert a.post(endpoint, json=spec).status_code == 413
    spec["rows"] = []
    result = ok(a.post(endpoint, json=spec))
    assert result["total"] is None and not result["points"] and result["selected"] == 0
    for output in ("summary", "rows"):
        assert (
            a.post(
                endpoint, json={**spec, "format": "xlsx", "output": output, "ifMatch": result["proof"]}
            ).status_code
            == 422
        )
