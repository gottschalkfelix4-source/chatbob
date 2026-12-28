"""Positive controls in a disposable, disconnected copy of the local Office image."""

import os
from io import BytesIO
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from pypdf import PdfReader

from server import documents
from server.db import migrate
from server.office import new_doc, new_slides
from server.sheets import new_book

from .document_checks_fixtures import archive
from .document_checks_worker import _isolated
from .helpers import ok, start
from .test_documents import change, get

# No externally supplied filenames or command strings.
INSIDE = """
import io, runpy, subprocess, sys
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
convert = runpy.run_path('/worker.py')['convert']
source = ZipFile(io.BytesIO(sys.stdin.buffer.read()))
buf = io.BytesIO()
with ZipFile(buf, 'w', ZIP_DEFLATED) as out:
    out.writestr('office', subprocess.check_output(['soffice', '--version']))
    out.writestr('ocr', subprocess.check_output(['tesseract', '--version']))
    for version in ('v1', 'v2', 'v3'):
        out.writestr(version + '.pdf', convert('xlsx', source.read(version + '.xlsx')))
    for src, targets in [('v2.xlsx', ('ods', 'xls')), ('sample.docx', ('odt', 'doc')), ('sample.pptx', ('odp', 'ppt'))]:
        file = Path('/tmp') / src
        file.write_bytes(source.read(src))
        for ext in targets:
            subprocess.run(['soffice', '-env:UserInstallation=file:///tmp/lo', '--headless',
                            '--convert-to', ext, '--outdir', '/tmp', str(file)],
                           stdout=subprocess.DEVNULL, check=True, timeout=20)
            raw = file.with_suffix('.' + ext).read_bytes()
            out.writestr(ext, raw)
            out.writestr('roundtrip.' + ext, convert(ext, raw))
sys.stdout.buffer.write(buf.getvalue())
"""


def run():
    with TemporaryDirectory(prefix="document-checks-office-") as home:
        os.environ["CHATBOB_DATA"] = home
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        os.environ.pop("CHATBOB_MASTER_KEY", None)
        migrate()
        a = start()
        f = ok(a.post("/api/files", files={"file": ("Kosten.xlsx", new_book(True))}))
        inputs = {
            "sample.docx": new_doc("Abnahme", "Freigabe 123"),
            "sample.pptx": new_slides("Abnahme", "Freigabe 123"),
            "v1.xlsx": get(a, f),
        }
        for rev, (key, value) in enumerate([("Planung!C3", 165), ("Planung!B3", 5)], 1):
            ok(change(a, f, [{"target": key, "value": value}], base=rev))
            inputs[f"v{rev + 1}.xlsx"] = get(a, f)
        with ZipFile(BytesIO(_isolated(archive(inputs), INSIDE))) as files:
            print(files.read("office").decode().splitlines()[0])
            print(files.read("ocr").decode().splitlines()[0])
            for version, total in (("v1", "3300"), ("v2", "3360"), ("v3", "3525")):
                pages = PdfReader(BytesIO(files.read(version + ".pdf"))).pages
                text = ["".join(p.extract_text().split()).replace(",", "").replace(".", "") for p in pages]
                assert len(text) >= 2 and total in text[0] and total in text[-1]
                print(version, total, "Planung + Bericht")
            for ext in ("ods", "xls", "odt", "doc", "odp", "ppt"):
                raw = files.read(ext)
                read = ok(a.post("/api/files", files={"file": ("Altformat." + ext, raw)}))
                assert read["meta"]["type"] == "conversion"

                def matching_only(value, fmt, expected=ext, sample=raw):
                    assert fmt == expected and value == sample
                    return files.read("roundtrip." + fmt)

                documents.bridge = matching_only
                converted = ok(a.post("/api/files/" + read["id"] + "/convert"))
                assert converted["id"] != read["id"] and get(a, read) == raw
                result = ok(a.get(f"/api/files/{converted['id']}/view"))["view"]
                if ext in ("ods", "xls"):
                    assert result["sheets"][0]["cells"]["D5"]["value"] == 3360
                else:
                    assert "Freigabe 123" in str(result)
                print(ext, "->", converted["meta"]["ext"], "readable")


if __name__ == "__main__":
    run()
