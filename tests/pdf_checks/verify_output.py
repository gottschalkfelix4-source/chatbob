"""Independent checks for the synthetic downloads from flows.spec.ts."""

import shutil
import subprocess
from pathlib import Path

import openpyxl
import pypdfium2 as pdf
from pypdf import PdfReader


def check():
    root = Path(__file__).resolve().parents[2] / ".local" / "pdf-ui"
    raster = shutil.which("pdftoppm")
    for name in ("area", "text", "table", "pages"):
        path = root / (name + ".pdf")
        page_count = 2 if name == "pages" else 1
        assert len(PdfReader(path).pages) == page_count
        with pdf.PdfDocument(str(path)) as doc:
            assert len(doc) == page_count
            lines = []
            for n in range(page_count):
                page = doc[n]
                textpage = page.get_textpage()
                lines.append(textpage.get_text_bounded())
                textpage.close()
                if not raster:
                    bitmap = page.render(scale=1)
                    bitmap.to_pil().save(root / f"{name}-{n + 1}.png")
                    bitmap.close()
                page.close()
        text = "\n".join(lines)
        assert "8597" not in text
        if name == "area":
            assert "Kontrollwert 842" in text and "Monitor" not in text
        if name == "text":
            assert "660 EUR" in text and "OCR" in text and "Prüfnummer Nord 1749" in text
            assert text.count("Einkauf Nord") == 2
        if name == "table":
            assert "00017" in text and "=2+2" in text
        if name == "pages":
            assert "Prüfnummer Nord 1749" in lines[1]
        if raster:
            subprocess.run([raster, "-r", "72", "-png", str(path), str(root / name)], check=True)
        print(path.name, page_count, "pages", "Poppler" if raster else "PDFium")

    for name in ("table", "mobile"):
        path = root / (name + ".xlsx")
        book = openpyxl.load_workbook(path)
        sheet = book.active
        assert sheet["A4"].data_type == "s" and sheet["A4"].value == "=2+2"
        assert sheet["B2"].value == "00017"
        assert sheet["C3"].value == "660,00 EUR"
        print(path.name, sheet.title, "literal cells")
        book.close()

    text = (root / "extracted.txt").read_text("utf-8")
    assert "Seite 2 · OCR" in text and text.count("Einkauf Nord") == 2
    assert "660 EUR" in text and "Prüfnummer Nord 1749" in text and "8597" not in text


if __name__ == "__main__":
    check()
