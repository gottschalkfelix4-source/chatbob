"""Read via stdin in the CI app container, exercising the packaged Office socket."""

import os
import wave
from io import BytesIO

from docx import Document
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader

from server.formats import bridge
from server.office_generation import build
from server.sheets import edit_book


def verify():
    # Keep these synthetic checks independent of setup, users, file storage and providers.
    assert os.geteuid() == 10001
    output = BytesIO()
    doc = Document()
    doc.add_paragraph("Chatbob 4711")
    doc.save(output)
    pdf = PdfReader(BytesIO(bridge(output.getvalue(), "docx")))
    assert len(pdf.pages) == 1 and "4711" in pdf.pages[0].extract_text()

    raw = build(
        "xlsx",
        "# IT\n## Planung\n| Posten | Menge | Einzelpreis |\n|---|---|---|\n| Server | 2 | 1200 |\n| Speicher | 4 | 150 |\n| Netzwerk | 1 | 300 |",
        "Erstelle eine Excel-Datei mit Menge mal Einzelpreis, Summenzeile, Blatt Bericht und Säulendiagramm in Euro.",
    )[1]
    changed = edit_book(raw, [{"target": "Planung!C3", "before": 150, "value": 165}])
    pdf = PdfReader(BytesIO(bridge(changed, "xlsx")))
    pages = ["".join(page.extract_text().split()).replace(",", "").replace(".", "") for page in pdf.pages]
    assert len(pages) >= 2 and "336000" in pages[0] and "336000" in pages[-1]
    print("LibreOffice verified calculated XLSX, modified cost and report via local socket.")

    output = BytesIO()
    page = Image.new("RGB", (720, 360), "white")
    ImageDraw.Draw(page).text(
        (360, 185), "RECHNUNG 4711", fill="black", font=ImageFont.load_default(size=60), anchor="mm"
    )
    page.save(output, "PNG")
    assert b"4711" in bridge(output.getvalue(), "png")

    output = BytesIO()
    with wave.open(output, "wb") as silent:
        silent.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        silent.writeframes(bytes(16000))
    with wave.open(BytesIO(bridge(output.getvalue(), "av-audio-wav")), "rb") as audio:
        assert audio.getparams()[:4] == (1, 2, 16000, 16000)
        assert audio.readframes(16000) == bytes(32000)
    print("Office socket verified: DOCX to PDF, local OCR and silent WAV conversion.")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Checks require assertions")
    verify()
