# Dateiannahme und geschützte Kurzansicht

## Ältere Office-Formate

Chatbob speichert nach der Dateiprüfung das Original. Ein solches Original hat noch keinen suchbaren Dokumenttext. Im Dokumentfenster stehen das Zielformat, der Zielbereich und die wichtigsten Prüfpunkte. Erst ein Klick startet die lokale Konvertierung. **Als Kopie importieren** öffnet die neue Datei und lässt den bisherigen Chat-Anhang stehen. **Importieren und Anhang ersetzen** tauscht im Entwurf genau diese Quelle gegen die neue Datei aus. Beide Wege erhalten das Original. Es wird keine Nachricht gesendet.

| Original     | Neue Datei | Nach dem Import prüfen                                  |
| ------------ | ---------- | ------------------------------------------------------- |
| ODT oder DOC | DOCX       | Seitenumbrüche, Schriften, Felder, Kopfzeilen           |
| ODS oder XLS | XLSX       | Formeln, Datums- und Zahlenformate, Diagramme           |
| ODP oder PPT | PPTX       | Objektpositionen, Schriften, Animationen, Foliennotizen |

Die Funktion deckt die genannten OpenDocument-Pakete und binären Office-Formate im Compound-File-Format ab. Bei ODF werden deklarierter Dateityp, Manifest, Dokumentkörper und Endung gemeinsam geprüft. Bei den älteren binären Office-Formaten dient die Vorprüfung des Containers und der Verzeichniseinträge zur Formaterkennung. Makrokomponenten, aktive oder eingebettete Programme und bekannte geschützte Pakete werden zurückgewiesen. Die Vorprüfung ist kein vollständiger Virenscanner. Der Office-Dienst muss weiterhin isoliert und ohne Netz laufen. Der Server liest das erzeugte Office-Paket vollständig mit dem regulären Importpfad ein, bevor er die Kopie speichert. Bei Fehlern bleibt nur das Original.

Der Browser sendet im Auftrag `POST /api/files/{oid}/convert` die angezeigte `rev` und `project`, bei persönlichen Dateien `null`. Für bestehende Clients ohne diese Angaben ist der Abruf auf eigene persönliche Originale der ersten Version beschränkt. Der Server überprüft Konto, Office-, Upload- und Exportrecht, Sicht-, Nutzungs- und Downloadrechte der Quelle sowie Schreibrecht im Zielprojekt vor dem Worker-Aufruf und nochmals im abschließenden Schreibvorgang. Änderungen an der Version, am Bereich, an der lokalen Beschränkung oder an der Gültigkeit können einen erneuten Import erfordern.

- Die Kopie erhält eine eigene ID und Versionsgeschichte. Herkunft und ursprüngliche Version stehen in `meta.conversion`. Für ein Original im Projekt bleibt die Kopie im selben Projekt. Bei einer persönlichen Freigabe mit zulässigem Download entsteht die Kopie im eigenen Konto. Individuelle Quellfreigaben werden nicht auf die Kopie übertragen. Ein späterer Widerruf am Original zieht eine bereits erstellte Kopie ebenso wenig zurück wie einen vorher gestatteten Download.
- Die Beschränkung auf lokale Verarbeitung bleibt erhalten. Temporäre Kopien laufen zusammen mit dem Original ab.
- Die zusätzliche Aktion zum Ersetzen ist an Konto, Entwurf, Chat, Zweig, Objekt-ID und Revision gebunden. Während eines weiteren Uploads oder bei ungeklärten Entwurfsänderungen entfällt sie. Ändert sich der Entwurf während der Konvertierung, bleibt der Anhang erhalten. Ein erfolgreich geprüfter Import ist dann bereits als Kopie gespeichert.

## Passwortgeschützte PDFs

Der normale Upload beendet die Annahme eines geschützten PDFs vor einer automatischen Passwortprüfung. Es entsteht kein Bibliothekseintrag. Im Chat und in der Bibliothek kann eine berechtigte Person den fehlgeschlagenen Upload über **Kurzansicht mit Passwort** ansehen. Benötigt werden eine angemeldete Browsersitzung, die Rechte `upload` und `office` sowie das **bereits bekannte Passwort**. Wer das Passwort nicht hat, kann diese Funktion nicht nutzen.

1. Im Dialog die gewünschte Startseite und das vorhandene PDF-Passwort eingeben. Das Passwort gehört ausschließlich in dieses Feld.
2. **Für diese Ansicht öffnen** übermittelt das PDF und das Passwort einmal an den eigenen Chatbob-Server. Er verwendet die reguläre PDFium-Passwortfunktion für genau diesen Aufruf und liefert höchstens sechs Seiten als Bilder. Ein anderer Seitenbereich erfordert eine neue Eingabe und Bestätigung.
3. **Ansicht schließen** beendet den Dialog sofort. Beim Verlassen des Tabs, bei Abmeldung oder spätestens drei Minuten nach Öffnen des Dialogs schließt die Ansicht automatisch. Ein erneuter Aufruf startet mit leerem Passwortfeld.

Die Kurzansicht unterstützt PDFs bis 12 MiB und 400 Seiten. Pro Bild sind bis zu 1.600 Pixel an der langen Kante vorgesehen. Die JPEG-Ausgabe ist pro Auftrag auf insgesamt 6 MiB begrenzt. Formularfelder und Annotationen können fehlen. Es gibt keine Textausgabe, OCR, Dateiversion, Uploadfreigabe, Indexierung, Modellanfrage oder entschlüsselte PDF zum Download. Passwortgeschützte Office-Dateien werden weiterhin abgelehnt.

### Betrieb und Datenschutz

- Die Kurzansicht läuft auf dem eigenen Server. Sie ist keine reine Browserlösung. `POST /api/files/protected-preview` erfordert eine passende Herkunft, den aktuellen Kontobezug und HTTPS. Direkt auf einem Gerät ist auch HTTP über Loopback möglich. Hinter dem eigenen TLS-Proxy `CHATBOB_ORIGIN` auf den öffentlichen HTTPS-Ursprung setzen. Anfrage- und Antwortkörper dürfen weder durch den Proxy noch durch Diagnosewerkzeuge protokolliert oder auf Platte gepuffert werden. Bei einem Proxy mit temporärer Dateipufferung diese für den genannten Pfad deaktivieren.
- Der Client überträgt den Inhalt im POST-Körper. Eingabewerte werden weder in die URL oder einen Header geschrieben noch im Chatentwurf oder Webspeicher abgelegt. Der Server verarbeitet diesen Aufruf ohne Multipart-Datei oder Datenbankeintrag. Der kurzlebige Python-Prozess erhält die Eingabe über die Standardeingabe und startet ohne übernommene Anwendungsgeheimnisse. Die Ausgabe enthält nur Seitenanzahl, Startseite und JPEG-Daten. Die Sitzung wird vor der Rückgabe nochmals geprüft. Die HTTP-Antwort setzt `Cache-Control: no-store`.
- Die Verarbeitung ist auf zwei parallele Aufträge und sechs Aufrufe je Nutzer und Minute pro Serverprozess begrenzt. Das Zeitlimit für das Einlesen liegt bei 25 Sekunden, das des Renderers bei 12 Sekunden. Unter Linux gelten zusätzlich acht CPU-Sekunden und 640 MiB virtueller Adressraum. Der Renderer verwendet weder ein Dateiprofil noch eine Datenbankverbindung. Der separate Prozess läuft mit dem Betriebssystemkonto der Anwendung und ist keine eigenständige virtuelle Maschine.
- Der Ablauf schließt die Ansicht. Eine garantierte physische Löschung aller vorübergehenden Speicherkopien im Browser, Betriebssystem oder Proxy ist daraus nicht ableitbar. Der Client kann außerdem bereits sichtbare Seiten fotografieren oder anderweitig festhalten. Das abgewiesene Original bleibt im aktuellen Browser bis zum Entfernen für eine Wiederholung ausgewählt. Ein wiederhergestellter Entwurf enthält höchstens einen Platzhalter.

## Isolierte Nachweise

Die [PDF-Prüfung](PDF-CHECKS.md) beschreibt Port, Voraussetzungen und lokales Frontend-Build. Mit den bereits lokal vorhandenen Images `chatbob-office:local` und `chatbob-web:local` in einer eigenen Umgebung ohne Produktivkonfiguration ausführen.

```powershell
$env:UV_OFFLINE = "1"
uv run --frozen python -m pytest -q tests/test_intake.py
uv run --frozen python -m tests.document_checks_office
uv run --frozen python -m tests.pdf_checks.linux_short
node node_modules/vite/bin/vite.js build --outDir .local/pdf-ui/dist
node node_modules/@playwright/test/cli.js test -c tests/pdf_checks/playwright.config.ts intake.spec.ts
```

- **13 Python-Fälle** zur Dateiannahme und **sechs Chromium-Abläufe** bestanden. Zusammen mit den [PDF-Prüfungen](PDF-CHECKS.md) sind es 78 Python- und neun Browserfälle. Beim Test zweier gleichnamiger Anhänge blieb der erste Eintrag unverändert. Während des zweiten Uploads war die Austauschaktion gesperrt. Der Test mit absichtlich verzögerter Rückgabe ließ den neu bearbeiteten Entwurf unverändert.
- Der echte Office-Dienst im netzlosen Wegwerfcontainer mit LibreOffice 26.8.3.1 hat alle sechs Eingabeformate konvertiert. Geprüft wurden der Erhalt der Quelldatei und lesbare Zielinhalte einschließlich der berechneten Summe 3360. Die synthetische ODT-Datei wurde zusätzlich im Chromium-Browser importiert und im DOCX-Editor wieder geöffnet.
- Die Gegenprobe für den Linux-Renderer nutzte das lokale Laufzeitimage `sha256:e4a91956197609b44cf401276732b5f88bc79aa9d404dfcf57285a10521b3dd8` mit der aktuellen Python-Quelle `d1bc0a7f760d32391c95b7d075c2b73986b84c7ee1464fbd3ab5492da4f17283`. Der Test lief mit deaktiviertem Netz, ohne Verzeichnisfreigaben, schreibgeschützt als UID 10001. Der Worker gab zwei JPEGs der Seiten 2 und 3 zurück. Dabei wurde nur der Renderer im Image getestet. Der vollständige Anwendungsablauf lief in der separaten lokalen Testinstanz auf Port 18183.
- Ein Test prüft die synthetischen Passwortdaten in den Chatbob-Protokollen und den Dateien des isolierten Anwendungsverzeichnisses auf unbeabsichtigte Speicherung. Der Browsertest überwacht Anfragen, Webspeicher, Konsole und Ansichtsablauf. Die Prüfungen decken weder Drittanbieter-Proxys noch Systeme anderer Betreiber ab.
