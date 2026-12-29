# PDF-Auszüge und Prüfung von T14

## Bedienung

1. Im PDF-Bereich mit der Seitennavigation oder der Textsuche die gewünschte Seite öffnen. Bei einem Scan die lokale OCR für die betreffende Seite ausdrücklich starten. Sie ergänzt den durchsuchbaren Text dieser Dateiversion. Das PDF selbst bleibt unverändert.
2. Für einen Ausschnitt **Bereich auswählen** aktivieren und ein Rechteck aufziehen. Auf einem Touchscreen anschließend den Auswahlmodus zum normalen Scrollen wieder ausschalten. **Markieren** und **Kommentieren** legen Änderungen im Entwurf an. Die gerenderte Vorschau zeigt auch Drehungen und Markierungen vor dem Speichern.
3. Vor dem Export offene Änderungen speichern oder verwerfen. **Auszug** öffnet die Auswahl für die gespeicherte Version. **Aktuelle Seite**, **Alle Seiten**, **Suchtreffer** und Eingaben wie `1–3, 5` stehen zur Verfügung. Bis zu 30 Seiten werden in Dokumentreihenfolge übernommen.
4. Über **Auszug prüfen** die Seitenminiaturen, Textstellen oder Tabellen kontrollieren. Änderungen an der Auswahl erfordern eine neue Vorschau. Die Ausgabe landet als Download im Browser. Es wird keine Kopie in der Bibliothek erzeugt und kein Auftrag an ein KI-Modell gesendet.

| Auswahl  | Ergebnis                                                                                                                                        | Grenzen                                                                                                                                                                                                                  |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Seiten   | Neues PDF mit dem ausgewählten statischen Seiteninhalt. Die Miniaturen entstehen aus diesem Auszug.                                             | Interaktive Anmerkungen, Links, Formularfelder und der separat gespeicherte OCR-Text entfallen. Bereits in den Seiteninhalt eingebrannte Elemente bleiben erhalten. Die Funktion ist kein Werkzeug zum Schwärzen.        |
| Text     | UTF-8-Textdatei oder neu gesetztes PDF mit Seitenangaben. Ein aufgezogenes Rechteck kann den nativen Text auf eine einzelne Stelle beschränken. | Für OCR gibt es nur ganze Seiten ohne Wortkoordinaten. Bei Zeichen außerhalb der verfügbaren PDF-Schrift warnt die Vorschau. TXT bewahrt diese Zeichen.                                                                  |
| Tabellen | XLSX mit einem Blatt je Tabelle, Kopfzeile, Filter und fixierter erster Zeile oder ein PDF-Bericht.                                             | Die erste Zeile gilt als Überschrift. Um Kennnummern, Beträge mit Einheit und formelähnliche Inhalte wörtlich zu erhalten, werden die Zellen als Text geschrieben. Die Zuordnung besonders bei Scans am Original prüfen. |

Für die lokale OCR gilt eine Seite mit längerem Text ebenfalls als möglicher Scan, wenn eine ausreichend große Rastergrafik mindestens rund 18 % der Seite belegt. Ein kleines Logo allein löst diese Kennzeichnung im Test nicht aus. Die Heuristik kann etwa Fotos erfassen oder verschachtelte beziehungsweise sehr kleine Scanbereiche übersehen. Der OCR-Lauf blendet Anmerkungen aus. Der Abgleich erhält native Zeilen, die OCR übersehen hat. Unterschiedliche Zahlen werden nicht still zusammengelegt.

Die Tabellensuche wertet die Position getrennter Textabschnitte oder Zeilen mit sichtbaren Spaltenabständen, Tabulatoren, Semikolon oder senkrechtem Strich aus. Mindestens zwei aufeinanderfolgende Zeilen mit gleich vielen Spalten sind nötig. Verschachtelte Köpfe, zusammengeführte Zellen und frei positionierte Texte lassen sich damit nicht zuverlässig rekonstruieren. Die Vorschau läuft ohne automatische OCR. Grenzen je Auszug sind 120.000 Textzeichen, 30 Tabellen, 2–16 Spalten, 500 Zeilen pro Tabelle und 1.000 Zeichen pro Zelle. Bei Überschreitung einen kleineren Bereich wählen.

## Zugriff und Versionsstand

- Ein **Originaldownload** oder ein PDF-Auszug ganzer Seiten erfordert `export` und das Dateirecht `download`. Das Original enthält alle seine vorhandenen Seiteninhalte und Annotationen. Ein **Text- oder Tabellenauszug** benötigt darüber hinaus `use`. Das gilt auch für „Extrahierter Text“ im allgemeinen Downloadmenü eines PDFs. Wird `use` während der Extraktion entzogen, scheitert die Ausgabe. Der zulässige Download des unveränderten Originals bleibt möglich.
- `POST /api/files/{oid}/pdf/page` rendert eine Entwurfsseite aus `base`, `changes` und `page` mit der regulären Änderungsprüfung. Ein Entwurf erfordert `office` und das Bearbeitungsrecht an der Datei. Das Bild schreibt keine neue Revision. Eine veraltete Basis wird abgelehnt.
- `POST /api/files/{oid}/pdf/extract` erwartet `rev`, `pages`, `mode` (`pages`, `text` oder `tables`) und optional `rect` für nativen Text auf einer Seite. Eine Vorschau erfordert bereits `export` und `download`. Für Text und Tabellen ist zusätzlich `use` nötig. Vor der Rückgabe prüft der Server die Sitzung, die Rechte und den Datenstand erneut.
- Der Download mit `format` (`pdf`, `txt` oder `xlsx` je nach Auswahl) verwendet den `proof` der Vorschau als `ifMatch`. Die Prüfung umfasst Objekt, Revision, Dateiinhalt, Textanker, Auswahl und Ergebnis. Auch eine nachträglich abgeschlossene OCR kann eine neue Prüfung erfordern. Fehler 409 bedeutet hier, dass die Auswahl erneut geprüft werden muss.
- Der Import geschützter PDFs bleibt gesperrt. Für ein bereits bekanntes Passwort steht getrennt davon eine [zeitlich begrenzte Kurzansicht](INTAKE.md) ohne Übernahme in die Bibliothek zur Verfügung. Das sichtbare Rechteck der regulären PDF-Bearbeitung bezieht sich auf den Schnitt von CropBox und MediaBox und berücksichtigt den Ursprung sowie Drehungen um 0, 90, 180 und 270 Grad.

## Lokale Abnahme

Geprüft mit ausschließlich synthetischen Konten und Dateien. Die Chromium-Tests starten eine eigene temporäre Instanz auf `127.0.0.1:18183`. Der Browser sperrt andere Ziele, der Server sperrt ausgehende Auflösung. Der Testadapter akzeptiert für OCR nur das vorab berechnete PNG der zweiten Testseite. Er startet das bereits lokal vorhandene Image `chatbob-office:local` in einem netzlosen, schreibgeschützten Wegwerfcontainer. Verwendete Image-ID war `sha256:da40a8c20702e7bededebaaf47e2751a7bdf134c6a125f0d95621e4ebc61e546`. Es wurden weder Produktivdaten noch externe Anbieter benutzt.

Mit vorhandenen lokalen Abhängigkeiten, installiertem Playwright-Chromium und dem Office-Image im Projektverzeichnis ausführen. Für dieses Beispiel eine separate PowerShell ohne Konfiguration einer laufenden Instanz verwenden.

```powershell
$env:UV_OFFLINE = "1"
uv run --frozen python -m pytest -q tests/test_pdf_workflow.py tests/test_document_checks.py tests/test_documents.py tests/test_office_generation.py tests/test_research.py
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vite/bin/vite.js build --outDir .local/pdf-ui/dist
node node_modules/@playwright/test/cli.js test -c tests/pdf_checks/playwright.config.ts flows.spec.ts
uv run --frozen python -m tests.pdf_checks.verify_output
```

- **65 Python-Prüfungen** bestanden. Die Fälle umfassen verschobene Seitenränder und alle vier Drehwinkel, sichtbare Pixel an der Markierung, PDF-Kommentare, Gleichheit von Entwurfsbild und gerenderter gespeicherter Version, Auszüge ohne Anmerkungen, veraltete OCR-Ergebnisse, unzulässige Eingaben und Rechteentzug während der Verarbeitung. Die bestehenden Annahmetests für beschädigte, geschützte und makrohaltige Testdateien liefen mit.
- **Drei Chromium-Abläufe** bestanden. Der Desktop-Test erkennt auf Seite 2 der Mischdatei `Beleg 4518` unter einem längeren nativen Absatz. `Prüfnummer Nord 1749` bleibt auffindbar. Die Suche ermöglicht die Auswahl beider Trefferseiten. Die ungewählte dritte Seite mit `8597` fehlt in den Exporten. Ein zweiter Test dreht die Seite, setzt Markierung und Notiz, speichert v2 und liest den Bereich erneut aus. Die Touch-Emulation bei 360 CSS-Pixeln prüft den Auswahlmodus, Eingabefehler, Vorschau und Tabellendownload. Sie ersetzt keinen Test auf einem physischen Mobilgerät.
- **Downloads unabhängig geöffnet.** `tests.pdf_checks.verify_output` liest vier PDF-Dateien mit pypdf und PDFium, prüft die heruntergeladene Textdatei und öffnet beide XLSX-Dateien mit openpyxl. `00017` bleibt erhalten und `=2+2` ist eine Textzelle. Die fünf PDF-Seiten wurden mit Poppler gerendert und visuell geprüft. Im lokalen Poppler fehlten Anzeigeschriften für Symbol und ArialUnicode. Die geprüften deutschen Textstellen und Beträge blieben lesbar. Ohne `pdftoppm` verwendet das Prüfskript PDFium für die Vorschaubilder.
- Testausgaben und Bildschirmfotos liegen nach dem Lauf unter `.local/pdf-ui/`. Der Test verwendet nur die künstlich erzeugten Belege aus `tests/pdf_workflow_fixtures.py`. Die Ergebnisse sind kein Nachweis für beliebige OCR-Sprachen oder komplexe Tabellensätze.
