"""Read via stdin in the CI app container, exercising the packaged Office socket."""

import os
import wave
from io import BytesIO

from docx import Document
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader

from server.formats import bridge


def verify():
    # Keep these synthetic checks independent of setup, users, file storage and providers.
    assert os.geteuid() == 10001
    output = BytesIO()
    doc = Document()
    doc.add_paragraph("Chatbob 4711")
    doc.save(output)
    pdf = PdfReader(BytesIO(bridge(output.getvalue(), "docx")))
    assert len(pdf.pages) == 1 and "4711" in pdf.pages[0].extract_text()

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
