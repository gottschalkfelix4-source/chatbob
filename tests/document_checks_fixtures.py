"""Synthetic, reproducible document fixtures. No original files, external references or executable code."""

from io import BytesIO
from struct import pack_into
from zipfile import ZIP_DEFLATED, ZipFile

from openpyxl import Workbook
from pypdf import PdfWriter
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas

from server.formats import page_image
from server.sheets import new_book

PAPER = (600, 340)


def late_book():
    stream = BytesIO()
    book = Workbook()
    book.active.title = "Übersicht"
    for i in range(1, 106):
        book.active.append([f"Posten {i}"])
    sheet = book.create_sheet("Plan!West (2026)")
    sheet["AA173"], sheet["AB173"] = "Prüfpunkt", 860
    book.save(stream)
    return stream.getvalue()


def receipt(number=4518, amount=660):
    """The PDF text layer is discarded so the resulting PNG really needs OCR."""
    stream = BytesIO()
    canvas = Canvas(stream, pagesize=PAPER, invariant=True)
    canvas.setFillColorRGB(0.13, 0.27, 0.32)
    canvas.setFont("Helvetica-Bold", 34)
    canvas.drawString(44, 260, f"Beleg {number}")
    canvas.setLineWidth(1)
    canvas.setStrokeColorRGB(0.6, 0.66, 0.67)
    canvas.line(44, 232, 556, 232)
    canvas.line(44, 133, 556, 133)
    canvas.setFont("Helvetica", 26)
    canvas.drawString(44, 174, "Speicher" if number == 4518 else "Netzwerk")
    canvas.drawRightString(556, 174, "4 x 165 EUR" if number == 4518 else "1 x 300 EUR")
    canvas.setFont("Helvetica-Bold", 30)
    canvas.drawString(44, 70, "Gesamt")
    canvas.drawRightString(556, 70, f"{amount} EUR")
    canvas.save()
    return page_image(stream.getvalue(), 1, 2)


def mixed_pdf(extra=False, blank=False):
    stream = BytesIO()
    canvas = Canvas(stream, pagesize=PAPER, invariant=True)
    canvas.setTitle("Einkauf und Belege")
    for title, description in [
        ("Einkauf", "Die Belege folgen auf den nächsten Seiten."),
        ("Abschluss", "Prüfung der Rechnung im Dezember."),
    ]:
        canvas.setFont("Helvetica-Bold", 30)
        canvas.drawString(44, 240, title)
        canvas.setFont("Helvetica", 20)
        canvas.drawString(44, 180, description)
        canvas.showPage()
        if title == "Einkauf":
            canvas.drawImage(ImageReader(BytesIO(receipt())), 0, 0, *PAPER)
            canvas.showPage()
    if extra:
        canvas.drawImage(ImageReader(BytesIO(receipt(4519, 300))), 0, 0, *PAPER)
        canvas.drawString(44, 12, "Blatt vier")
        canvas.showPage()
    if blank:
        canvas.showPage()
    canvas.save()
    return stream.getvalue()


def locked_pdf():
    stream = BytesIO()
    writer = PdfWriter(clone_from=BytesIO(mixed_pdf()))
    writer.encrypt("synthetic-local-test")
    writer.write(stream)
    return stream.getvalue()


def inactive_storage(stream="VBA", root="Root Entry"):
    """Minimal Compound File containing only a root, a storage directory and an empty stream.

    No module, script, source, bytecode, macros or runnable content is present.
    """
    storage = bytearray(1536)
    storage[:8] = bytes.fromhex("D0CF11E0A1B11AE1")
    pack_into("<HHHHH", storage, 24, 0x3E, 3, 0xFFFE, 9, 6)
    end, free, fat = 0xFFFFFFFE, 0xFFFFFFFF, 0xFFFFFFFD
    pack_into("<IIIIIIII", storage, 36, 1, 0, 0, 4096, end, 0, end, 0)
    pack_into("<109I", storage, 76, 1, *([free] * 108))
    pack_into("<128I", storage, 1024, end, fat, *([free] * 126))
    for index, (name, kind, child) in enumerate(((root, 5, 1), (stream, 1, 2), ("Workbook", 2, free))):
        pos = 512 + 128 * index
        text = (name + "\0").encode("utf-16-le")
        storage[pos : pos + len(text)] = text
        pack_into("<HBBIII", storage, pos + 64, len(text), kind, 1, free, free, child)
        pack_into("<I", storage, pos + 116, end)
    return bytes(storage)


def archive(files):
    stream = BytesIO()
    with ZipFile(stream, "w", ZIP_DEFLATED) as z:
        for name, data in files.items():
            z.writestr(name, data)
    return stream.getvalue()


def workbook_parts():
    with ZipFile(BytesIO(new_book(True))) as z:
        return {name: z.read(name) for name in z.namelist()}


def macro_component():
    """A real OOXML macro-part declaration and relationship to an *inactive* storage."""
    parts = workbook_parts()
    parts["[Content_Types].xml"] = (
        parts["[Content_Types].xml"]
        .replace(
            b"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
            b"application/vnd.ms-excel.sheet.macroEnabled.main+xml",
        )
        .replace(
            b"</Types>",
            b'<Override PartName="/xl/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>',
        )
    )
    rel = "xl/_rels/workbook.xml.rels"
    parts[rel] = parts[rel].replace(
        b"</Relationships>",
        b'<Relationship Id="rId900" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" '
        b'Target="vbaProject.bin"/></Relationships>',
    )
    parts["xl/vbaProject.bin"] = inactive_storage()
    return archive(parts)
