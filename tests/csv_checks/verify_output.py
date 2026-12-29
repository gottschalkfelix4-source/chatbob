"""Read the actual downloads with standard CSV, XML and Open XML readers."""

import csv
from datetime import datetime
from pathlib import Path
from zipfile import ZipFile

import openpyxl
from defusedxml.ElementTree import fromstring

CHART = "http://schemas.openxmlformats.org/drawingml/2006/chart"
SHEET = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"


def verify():
    root = Path(__file__).resolve().parents[2] / ".local" / "csv-ui"
    with (root / "precision-360.csv").open("r", encoding="utf-8-sig", newline="") as stream:
        precise = list(csv.reader(stream, delimiter=";", strict=True))
    assert precise[1] == ["Gesamt", "999999999999999,00000000000001", "2"]
    print("360px: mixed precision total preserved as decimal text")
    for width in (360, 1366):
        for fmt, delimiter in [("csv", ";"), ("tsv", "\t")]:
            raw = root / f"records-{width}.{fmt}"
            assert raw.read_bytes().startswith(b"\xef\xbb\xbf")
            with raw.open("r", encoding="utf-8-sig", newline="") as stream:
                values = list(csv.reader(stream, delimiter=delimiter, strict=True))
            assert [r[0] for r in values] == ["Nummer", "001", "002", "004"]
            assert values[1][-1] == 'Müller; "Süd"\nZeile 2'
            assert values[2][2] == "-1.000,00" and values[2][-1] == "'=2+2"
        paths = [root / f"{file}-{width}.xlsx" for file in ("records", "summary", "tsv")]
        for path, chart in zip(paths, [None, "lineChart", "pieChart"], strict=True):
            with ZipFile(path) as output:
                assert output.testzip() is None
                sheet = fromstring(output.read("xl/worksheets/sheet1.xml"))
                assert not sheet.findall(f".//{{{SHEET}}}f")
                if chart:
                    xml = fromstring(output.read("xl/charts/chart1.xml"))
                    assert xml.find(f".//{{{CHART}}}{chart}") is not None
                    references = [n.text for n in xml.findall(f".//{{{CHART}}}f")]
                    assert "'Auswertung'!$B$2:$B$3" in references
        records, summary, tsv = [openpyxl.load_workbook(p).active for p in paths]
        assert list(records.values)[1] == (
            "001",
            "Nord",
            1234.56,
            True,
            datetime(2026, 12, 26),
            'Müller; "Süd"\nZeile 2',
        )
        assert records["F3"].value == "=2+2" and records["F3"].data_type == "s"
        assert records["C3"].value == -1000 and records["C4"].value == "ungeprüft"
        assert records.auto_filter.ref == "A1:F4" and records.freeze_panes == "A2"
        assert list(summary.values) == [
            ("Region", "Summe · Betrag", "Einträge"),
            ("Nord", 234.56, 2),
            ("Süd", 15.44, 1),
        ]
        assert list(tsv.values)[1:] == [("Ost", 4.35, 2), ("West", 2.1, 1)]
        print(f"{width}px: 2 text files, 3 workbooks, 2 chart references verified")


if __name__ == "__main__":
    verify()
