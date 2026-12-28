"""CSV and TSV import with exact original, inert export and explicit typing."""

import csv
import json
from datetime import datetime
from io import BytesIO, StringIO

import openpyxl

from server.db import db

from .helpers import account, client, ok, start
from .test_analysis import download, result, save, src
from .test_documents import change

PREVIEW = "/api/csv/preview"
FILES = "/api/files"


def submit(a, raw, options=None, name="Preise.csv", endpoint=PREVIEW):
    return a.post(endpoint, files={"file": (name, raw)}, data={"options": json.dumps(options or {})})


def get(a, item, target="original", rev=None):
    query = {"format": target}
    if rev:
        query["rev"] = rev
    response = a.get(FILES + "/" + item["id"] + "/download", params=query)
    assert response.status_code == 200, response.text[:200]
    return response.content


def rows(content, delimiter):
    return list(csv.reader(StringIO(content.decode("utf-8-sig"), newline=""), delimiter=delimiter))


def test_preview_is_ephemeral_and_preserves_quoting_characters_and_types():
    a = start()
    raw = (
        "Nr;Preis;Datum;Name;Mehrzeilig;Aktiv;Ausdruck\r\n"
        '001;1.234,56;26.12.2026;"Müller; ""Süd""";"links\nrechts";wahr;"  =1+1"\r\n'
        "002;-10,20;2026-02-28;Äpfel;Übersicht;false;@Test\r\n"
    ).encode("cp1252")
    preview = ok(submit(a, raw))
    opts = preview["options"]
    assert (opts["encoding"], opts["delimiter"]) == ("cp1252", ";")
    assert preview["rows"] == 3 and preview["width"] == 7 and preview["expressions"] == 2
    assert preview["sample"][1][0]["type"] == "text" and preview["sample"][1][0]["raw"] == "001"
    assert preview["sample"][1][1]["value"] == "1234.56"
    assert (
        preview["sample"][1][3]["raw"] == 'Müller; "Süd"'
        and preview["sample"][1][4]["raw"] == "links\nrechts"
    )
    assert preview["sample"][1][5]["type"] == "boolean"
    with db() as c:
        assert not c.one("SELECT 1 FROM versions")
        assert not c.one("SELECT 1 FROM resources WHERE kind='file'")
    item = ok(submit(a, raw, opts, endpoint=FILES))
    assert get(a, item) == raw
    view = ok(a.get(FILES + "/" + item["id"] + "/view"))["view"]
    cells = view["sheets"][0]["cells"]
    assert cells["B2"]["value"] == 1234.56 and cells["B2"]["raw"] == "1.234,56"
    assert cells["C2"]["value"] == "2026-12-26" and cells["C2"]["type"] == "d"
    xlsx = openpyxl.load_workbook(BytesIO(get(a, item, "xlsx")))
    sheet = xlsx.active
    assert sheet["A2"].value == "001" and sheet["B2"].value == 1234.56
    assert sheet["C2"].value == datetime(2026, 12, 26) and sheet["F2"].value is True
    assert sheet["G2"].data_type == "s" and sheet["G2"].value == "  =1+1"
    assert sheet["D2"].value == 'Müller; "Süd"' and sheet["E2"].value == "links\nrechts"
    for target, delimiter in (("csv", ";"), ("tsv", "\t")):
        record = rows(get(a, item, target), delimiter)
        assert record[1][6] == "'  =1+1" and record[2][6] == "'@Test"
        assert record[1][0] == "001" and record[2][1] == "-10,20" and record[1][4] == "links\nrechts"
    _, b = account(a)
    for target in ("csv", "tsv", "xlsx"):
        assert b.get(FILES + "/" + item["id"] + "/download", params={"format": target}).status_code == 404


def test_tsv_no_header_decimal_point_per_column_text_in_analysis_and_export():
    a = start()
    raw = b"123\t2.75\t2026-12-27\n124\t12.20\twrong\n"
    opts = {
        "headers": False,
        "decimal": ".",
        "infer": {"*": "auto", "A": "text", "B": "number", "C": "date"},
    }
    plan = ok(submit(a, raw, opts, "Test.tsv"))
    assert plan["options"]["delimiter"] == "\t" and plan["mismatches"] == 1
    item = ok(submit(a, raw, plan["options"], "Test.tsv", FILES))
    info = ok(a.post("/api/analysis/inspect", json=src(item)))
    assert info["rows"] == 2 and info["columns"][0]["type"] == "text"
    assert info["columns"][0]["label"] == "Spalte A"
    assert info["columns"][1]["type"] == "number"
    assert info["columns"][2]["type"] == "mixed"
    spec = {"source": src(item), "aggregate": "sum", "metric": "B"}
    summary = result(a, spec)
    assert summary["total"] == 14.95
    out = save(a, spec, summary)
    workbook = openpyxl.load_workbook(download(a, out))
    assert workbook["Daten"]["B2"].value == "123" and workbook["Daten"]["B2"].data_type == "s"
    assert workbook["Daten"]["C2"].value == 2.75
    assert rows(get(a, item, "csv"), ",")[0] == ["123", "2.75", "2026-12-27"]
    assert openpyxl.load_workbook(BytesIO(get(a, item, "xlsx"))).active["A1"].value == "123"


def test_sort_numerically_with_fixed_header_and_safe_round_trip():
    a = start()
    raw = b"Betrag|Kennung|Text\n10|0004|=1+2\n2|0002|@Start\n-5|0003|+Datum\n"
    item = ok(submit(a, raw, {"delimiter": "|"}, endpoint=FILES))
    ok(change(a, item, [{"target": "Daten!A1:A4", "op": "sort", "value": "asc"}]))
    parsed = rows(get(a, item), "|")
    assert parsed == [
        ["Betrag", "Kennung", "Text"],
        ["-5", "0003", "'+Datum"],
        ["2", "0002", "'@Start"],
        ["10", "0004", "'=1+2"],
    ]
    assert get(a, item, rev=1) == raw
    ok(change(a, item, [{"target": "Daten!B2", "value": "0009"}], base=2))
    assert rows(get(a, item), "|")[1] == ["-5", "0009", "'+Datum"]


def test_dangerous_literals_are_never_formulas_even_with_zero_width_spaces():
    a = start()
    literals = ["=A1", " \t+SUM(A1)", "\ufeff@foo", "\u200b-1+2", "＝11", "12345678901234567", "00127"]
    raw = ("Wert\n" + "\n".join(literals)).encode()
    item = ok(submit(a, raw, {"delimiter": ","}, endpoint=FILES))
    exported = rows(get(a, item, "csv"), ",")
    assert [r[0] for r in exported[1:]] == ["'" + v for v in literals[:5]] + literals[5:]
    sheet = openpyxl.load_workbook(BytesIO(get(a, item, "xlsx"))).active
    for i, v in enumerate(literals, 2):
        cell = sheet.cell(i, 1)
        assert cell.data_type == "s" and cell.value == v


def test_failed_preview_or_invalid_options_never_creates_a_file():
    a = start()
    assert submit(client(), b"A;B").status_code == 401
    for opts in (
        {"delimiter": "##"},
        {"encoding": "utf-16"},
        {"decimal": []},
        {"headers": 1},
        {"infer": {"A": "formula"}},
        {"infer": {"Z": "number"}},
        {"infer": ["auto"]},
        {"code": "noop"},
    ):
        for endpoint in (PREVIEW, FILES):
            assert submit(a, b"A;B\n1;2", opts, endpoint=endpoint).status_code == 422
    for endpoint in (PREVIEW, FILES):
        assert (
            a.post(endpoint, files={"file": ("Test.csv", b"A;B")}, data={"options": "{"}).status_code == 422
        )
    assert submit(a, b"Text", name="Text.txt").status_code == 422
    assert submit(a, b'A;B\n"Open;2', {"delimiter": ";"}).status_code == 422
    assert submit(a, b"A\x00B").status_code == 422
    assert submit(a, b"A;" * 515).status_code == 413
    with db() as c:
        assert not c.one("SELECT 1 FROM versions")
