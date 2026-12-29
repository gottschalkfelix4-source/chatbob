"""Self-contained pages. Only the scanned receipt is composed of raster pixels."""

from io import BytesIO

from pypdf import PdfWriter
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas

from .document_checks_fixtures import receipt


def sample_pdf(*, angle=0):
    stream = BytesIO()
    c = Canvas(stream, pagesize=(600, 480), invariant=True)
    c.setTitle("Einkauf Nord")
    c.setFillColorRGB(0.1, 0.22, 0.29)
    c.setFont("Helvetica-Bold", 22)
    c.drawString(70, 390, "Einkauf Nord")
    c.setFont("Helvetica", 13)
    for x, label in [(70, "Artikel"), (260, "Nummer"), (420, "Preis")]:
        c.drawString(x, 333, label)
    c.setLineWidth(1)
    c.line(70, 320, 530, 320)
    for y, labels in [
        (295, ("Monitor", "00017", "300,00 EUR")),
        (260, ("Speicher", "00023", "660,00 EUR")),
        (225, ("=2+2", "00029", "0,00 EUR")),
    ]:
        for x, label in zip((70, 260, 420), labels, strict=True):
            c.drawString(x, y, label)
    c.setFont("Helvetica-Bold", 18)
    c.drawString(70, 100, "Kontrollwert 842")
    c.showPage()
    c.setFont("Helvetica-Bold", 20)
    c.drawString(45, 430, "Einkauf Nord · Anlage")
    c.setFont("Helvetica", 12)
    c.drawString(45, 395, "Diese Anlage enthält eine eingescannte Rechnung und einen nativen Hinweis.")
    c.drawString(45, 370, "Prüfnummer Nord 1749. Bitte beide Teile einzeln lesen und gegenprüfen.")
    mark = ImageReader(BytesIO(receipt()))
    c.drawImage(mark, 45, 38, 510, 289)
    c.showPage()
    c.setFont("Helvetica-Bold", 20)
    c.drawString(45, 410, "Interne Zusammenfassung")
    c.setFont("Helvetica", 12)
    c.drawString(45, 370, "Diese Seite darf in einem Auszug der ersten beiden Seiten nicht auftauchen.")
    c.drawString(45, 340, "Nur eine kleine Bildmarke. Interner Prüfwert 8597.")
    c.drawImage(mark, 490, 40, 60, 34)
    c.showPage()
    c.save()
    w = PdfWriter(clone_from=BytesIO(stream.getvalue()))
    p = w.pages[0]
    p.cropbox.lower_left = (40, 40)
    p.cropbox.upper_right = (560, 440)
    if angle:
        p.rotate(angle)
    out = BytesIO()
    w.write(out)
    return out.getvalue()
