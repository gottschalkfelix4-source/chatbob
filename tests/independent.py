"""Independent, network-disabled LibreOffice/PDF read-back of actual API downloads."""

import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from pypdf import PdfReader

from server.db import migrate

from .document_checks_worker import office_image
from .fixtures import DIR, generate
from .helpers import ok, start
from .test_calculated_books import REQUEST, SOURCE, verify
from .test_documents import change, get, upload
from .test_excel_followup import attach
from .test_review import fetch, op, proposal, submit


def generated_workbook(a, pdfs):
    f = attach(a, SOURCE, REQUEST)
    original = get(a, f)
    verify(original, 3300, [2400, 600, 300])
    (pdfs / "calc1.xlsx").write_bytes(original)
    ops = [op("Planung!C3", 150, 165)]
    discarded = proposal(a, f, ops)
    ok(a.delete("/api/edits/" + discarded))
    assert get(a, f) == original
    eid = proposal(a, f, ops)
    ok(submit(a, f, eid, fetch(a, eid)["changes"]))
    accepted = get(a, f)
    verify(accepted, 3360, [2400, 660, 300])
    (pdfs / "calc2.xlsx").write_bytes(accepted)
    ok(change(a, f, [op("Planung!B3", 4, 5)], base=2))
    third = get(a, f)
    verify(third, 3525, [2400, 825, 300])
    (pdfs / "calc3.xlsx").write_bytes(third)
    assert get(a, f, 1) == original and get(a, f, 2) == accepted
    return f


def main():
    if not (DIR / "Kosten.xlsx").exists():
        generate()
    with TemporaryDirectory() as work:
        os.environ["CHATBOB_DATA"] = str(Path(work) / "data")
        os.environ["CHATBOB_SETUP_CODE"] = "independent-sample-26"
        migrate()
        pdfs = Path(work) / "roundtrip"
        pdfs.mkdir()
        a = start()
        generated = generated_workbook(a, pdfs)
        f = upload(a, "Kosten.xlsx")
        (pdfs / "v1.xlsx").write_bytes(get(a, f))
        for i, (k, v) in enumerate([("Planung!C3", 165), ("Planung!B3", 5)], 1):
            ok(change(a, f, [{"target": k, "value": v}], base=i))
            (pdfs / f"v{i + 1}.xlsx").write_bytes(get(a, f))
        d = upload(a, "Bericht.docx")
        ok(change(a, d, [{"target": "P2", "value": "LibreOffice Probe"}]))
        (pdfs / "Text.docx").write_bytes(get(a, d))
        s = upload(a, "Vortrag.pptx")
        view = ok(a.get("/api/files/" + s["id"] + "/view"))["view"]
        third = view["slides"][2]
        ok(
            change(
                a,
                s,
                [
                    {"target": third["shapes"][0]["id"], "value": "Neue Folie"},
                    {"target": third["id"], "op": "moveSlide", "value": 0},
                ],
            )
        )
        (pdfs / "Slides.pptx").write_bytes(get(a, s))
        subprocess.run(
            [
                "docker",
                "run",
                "--rm",
                "--pull=never",
                "--network",
                "none",
                "--read-only",
                "--cap-drop",
                "ALL",
                "--tmpfs",
                "/tmp:rw,size=500m",
                "--security-opt",
                "no-new-privileges",
                "--entrypoint",
                "soffice",
                "-v",
                str(pdfs) + ":/test",
                office_image("chatbob-office:dev"),
                "-env:UserInstallation=file:///tmp/lo",
                "--headless",
                "--convert-to",
                "pdf",
                "--outdir",
                "/test",
                *["/test/" + f.name for f in pdfs.iterdir()],
            ],
            check=True,
            timeout=90,
        )
        for f, needle in [
            ("calc1", "3300"),
            ("calc2", "3360"),
            ("calc3", "3525"),
            ("v1", "3300"),
            ("v2", "3360"),
            ("v3", "3525"),
            ("Text", "LibreOfficeProbe"),
            ("Slides", "NeueFolie"),
        ]:
            pdf = PdfReader(pdfs / (f + ".pdf"))
            clean = ["".join(p.extract_text().split()).replace(",", "").replace(".", "") for p in pdf.pages]
            print(f, len(pdf.pages), needle, [needle in text for text in clean])
            assert needle in clean[0], clean
            if f.startswith(("v", "calc")):
                assert needle in clean[-1], clean
            if f == "Slides":
                assert len(clean) == 3
        # Re-upload the bytes just opened in the independent reader. A duplicate
        # must retain a separate identity and never redirect to the latest rev.
        reloaded = (pdfs / "calc2.xlsx").read_bytes()
        assert reloaded == get(a, generated, 2)
        again = ok(a.post("/api/files", files={"file": ("Kosten.xlsx", reloaded)}))
        assert again["id"] != generated["id"]
        verify(get(a, again), 3360, [2400, 660, 300])
        ok(change(a, again, [op("Planung!B3", 4, 5)]))
        verify(get(a, again), 3525, [2400, 825, 300])
        assert get(a, generated, 2) == reloaded
        print("Generated XLSX re-uploaded from v2 with new identity and recalculated independently.")
        a.close()


if __name__ == "__main__":
    main()
