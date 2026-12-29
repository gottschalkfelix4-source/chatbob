# Dokumente und Vorschau

## Änderungen prüfen und Versionen vergleichen

1. Öffne beim fertigen Vorschlag **Änderungen prüfen** im Chat oder **Auswahl** in der Tabelle. Auf kleinen Bildschirmen zeigt das Symbol mit dem Plus- und Minuszeichen dieselbe Ansicht. Während des Live-Streams ist der Entwurf schreibgeschützt.
2. Wähle die gewünschten Gruppen. In einer leeren Excel-Kundenvorlage kannst du beispielsweise **Keine auswählen** und anschließend nur die Zeilen 4 und 6 markieren. Das Stiftsymbol öffnet die Korrektur. Bestätige den Wert mit dem Häkchen oder Enter, bei Absätzen mit Strg+Enter. Escape bricht die Eingabe ab. Während eine Korrektur offen ist, bleibt **Annehmen** gesperrt.
3. Die Vorschau berechnet die Auswirkungen der Auswahl neu. Wenn eine geänderte Formel auf ebenfalls geänderte Zellen verweist, gehören sie zusammen. Das gilt auch über mehrere Blätter hinweg. Bei unklaren Abhängigkeiten verlangt der Server die gemeinsame Übernahme. Neue Bezüge in einer manuellen Formelkorrektur können weitere Ziele erfordern.
4. **Rückgängig** und **Wiederholen** ändern die Auswahl im geöffneten Entwurf. Auf **Entwurf gesichert** warten, bevor du schließt. Dauerhafte Dateien behalten die Auswahl einschließlich übernommener Korrekturen an ausgewählten Zielen. Die Rückgängig-Liste, abgewählte Korrekturen und temporäre Entwürfe bleiben nur in der geöffneten Ansicht.
5. Prüfe die Zusammenfassung unter **Annehmen**. Erst **Version speichern** übernimmt die Auswahl und verwirft den übrigen Vorschlag. Bei einem anderen Bearbeitungsstand im zweiten Fenster neu laden. **Neu anfragen** verwirft nach Rückfrage den Vorschlag samt Korrekturen und legt die gespeicherte Datei in den Chat. Du formulierst und sendest die nächste Anfrage selbst.

Unter **Versionen → Versionen vergleichen** zwei gespeicherte Stände wählen. Die Pfeile tauschen die Richtung. Der Vergleich lädt die beiden Leseansichten ohne Modellaufruf. Er zeigt Inhalte und ausgewählte Formatmerkmale von Tabellen, Dokumenten, Folien und Texten. Das Ergebnis ist auf 120 Unterschiede und bei Textdateien auf 20.000 Zeilen begrenzt. Für das genaue Seitenlayout die jeweilige Druckansicht verwenden. PDF-Dateien haben keinen Inhaltsvergleich.

Tests für Auswahl, konkurrierende Fenster und Formelbezüge laufen mit `uv run --frozen pytest -q tests/test_review.py`. Die Browserprüfung im folgenden Abschnitt deckt auch das Korrigieren, Wiederöffnen, Verwerfen und Vergleichen ab.

## Dateien im Chat

Rechts neben dem Chat öffnet sich automatisch der Live-Entwurf. Du kannst zoomen, die Ansicht vergrößern und den Trennbalken verschieben. Wenn du selbst scrollst, bleibt die Leseposition erhalten. Auf dem Handy wechselt man zwischen **Chat** und **Datei**. Schließen lässt die Erstellung weiterlaufen. Über **Live-Entwurf öffnen** kannst du wieder einsteigen. **Stoppen** bricht den Auftrag ab. Unter **Einstellungen** lässt sich **Live-Entwürfe, neue Dateien und Uploads automatisch öffnen** ausschalten.

Die schreibgeschützte Vorschau zeigt abgeschlossene Zeilen oder geprüfte Änderungen. Je nach Inhalt siehst du einen Ausschnitt mit bis zu zehn Datenzeilen und acht Spalten, zehn Textabschnitten oder drei Folien. Eine sehr schnelle oder am Stück übertragene Antwort kann direkt zur fertigen Datei führen. Endgültiges Layout, Diagramme, Quellenanhänge und leere Eingabezeilen der Vorlage entstehen beim Export. Die Karte im Chat öffnet die ursprüngliche Version.

### In derselben Excel-Datei weiterarbeiten

Im privaten Chat mit einem Modell kannst du nach „Mach mir eine Excel-Vorlage für Kunden“ direkt „Füll die mal mit 10 Beispielkunden aus“ schreiben. Auch „Ändere die Telefonnummer vom ersten Kunden“, „Füge noch 2 Beispielkunden hinzu“ oder „Ergänze eine Spalte Ort“ beziehen sich auf die gespeicherte Arbeitsmappe.

1. Achte vor dem Senden auf **Bearbeiten · Kundenliste.xlsx**. Entferne die Markierung für eine gewöhnliche Nachricht. Fehlt die Markierung bei einem Änderungswunsch, öffne die aktuelle Datei und wähle **Mit KI bearbeiten**. Eine Zellenauswahl begrenzt dann den Auftrag.
2. Prüfe den Vorschlag. Erst **Annehmen** und **Version speichern** übernehmen die Werte. Schließe offene Entwürfe vor dem nächsten Auftrag ab. Mit **Neu anfragen** kannst du einen offenen KI-Vorschlag verwerfen und von der gespeicherten Version ausgehen.
3. Für weitere Änderungen kannst du die Datei offen lassen. Nach dem Schließen erkennt Chatbob die Arbeitsmappe unmittelbar nach der Erstellung oder einer angenommenen Änderung im selben Chatverlauf wieder. Die ursprüngliche Dateikarte zeigt weiterhin den damaligen Stand.

Chatbob erkennt gängige deutsche und englische Formulierungen. Für neue Zeilen oder eine neue Spalte rechts braucht es eine eindeutige, von Chatbob erstellte Tabelle mit Filter und Spaltenüberschriften. Pro Vorschlag sind bis zu 250 Zelländerungen möglich. Eine neue Spalte mit Überschrift und Werten bildet eine gemeinsame Gruppe. Prüfe Beispieldaten vor dem Speichern auf doppelte Einträge.

Im Einzelchat genügt ein Auftrag wie „Erstelle mir eine Excel-Datei mit den Spalten Artikel, Menge und Preis“ oder „Mach daraus eine Präsentation“. Für mehrere Ausgaben die Zielformate ausdrücklich nennen, z. B. „Erstelle Excel und PowerPoint mit einem Preisdiagramm. Testdaten in Euro sind Nord 105, West 112 und Süd 120.“ Chatbob erkennt deutsche und englische Aufträge für DOCX, XLSX, PPTX und PDF. Bei Modellvergleichen, Gruppenräumen und Zugriff über eingeschränkte API-Schlüssel ist die automatische Erstellung aus.

Alle gewählten Formate verwenden einen gemeinsamen Markdown-Entwurf aus einem Modellaufruf. Wähle im Live-Entwurf das Format, das sich anschließend im Editor öffnen soll. Ohne Auswahl öffnet sich die erste Datei. Die weiteren Karten öffnen die übrigen Ausgaben. Nachträgliche Änderungen betreffen jeweils nur die gewählte Datei. Bei Abbruch oder einem Fehler wird der gesamte Satz verworfen.

Bei Änderungen an XLSX, CSV, TSV, DOCX, PPTX, TXT und MD prüft der Server die vollständig empfangenen Schritte an einer temporären Kopie. Nur die Person, die den Auftrag gestartet hat, erhält die Live-Ansicht. Sie zeigt bis zu zwölf der letzten Änderungen. Der Server verwirft die Vorschau bei Abbruch, Rechteentzug oder Versionswechsel. Erst der vollständige, geprüfte Vorschlag kann gespeichert werden.

Die Browserprüfung mit simuliertem Modell lässt sich über `npm run build -- --outDir .local/liveoffice/dist` und danach `npx playwright test -c tests/liveoffice/playwright.config.ts` ausführen. Die Tests halten den Datenstrom gezielt an, prüfen Zwischenstände und vergleichen die gespeicherten Dateibytes vor und nach der Freigabe.

Wenn du zusätzlich ausdrücklich eine Websuche anforderst, gelten die [Suchregeln und Freigaben](RESEARCH.md). Die Dateien enthalten ein Quellenverzeichnis aus den abgerufenen Belegen, bei Excel ein separates Blatt. Leere Excel-Vorlagen behalten ihre Eingabestruktur ohne Quellenblatt. Ziffern in eckigen Klammern verweisen auf die gefundenen Quellen. Prüfe Aktualität, Preis und Zuordnung am Original. Die Prüfung eines Links belegt keine inhaltliche Aussage.

Bei einem Diagrammwunsch sucht Chatbob eine Tabelle mit 2 bis 40 eindeutigen Bezeichnungen in der ersten Spalte und einer lückenlosen Zahlenspalte mit einheitlichen Einheiten. Preise haben Vorrang. Excel enthält bis zu zwei native Diagramme, PowerPoint bis zwölf Kategorien ein horizontales Balkendiagramm. Andere Diagrammtypen können in der Webansicht als Werte erscheinen. Die Druckansicht zeigt die gerenderte Folie.

Der Aktivitätsverlauf über der Antwort lässt sich aufklappen. Er zeigt die tatsächlich gemeldeten Phasen und die Zeit zwischen ihren Starts. Die Gesamtdauer umfasst auch Wartezeit. Im Verlauf bleiben höchstens 96 Einträge. Quellen und Suchergebnisse werden getrennt angezeigt.

Für neue Dateien braucht das Konto die Rechte **Office** und **Upload**, zum Herunterladen zusätzlich **Export** und die Downloadberechtigung der Datei. Neue Dateien sind privat und überschreiben keine vorhandene Version. In temporären Chats laufen sie mit dem Chat ab. Aus Modelltext erzeugte Tabellen übernehmen Daten und Zahlen. Formeln aus diesem Text werden nicht ausgeführt.

Die Vorschau öffnet die gespeicherte Version. Office-Seiten rendert der Office-Container über den gemeinsamen Socket. Ist er nicht erreichbar, zeigt die Chatkarte nach Möglichkeit einen Auszug. PDF-Dateien rendert der Webcontainer direkt. Die vollständige Druckansicht ist im Editor erreichbar.

Die zehn Browserfälle unter `tests/officeview` prüfen manuelle Erstellung, Vorschau, Chatdateien, automatisches Öffnen, Folgefragen, Download und die Codeanzeige. Sie benötigen ein lokal gebautes `chatbob-office:local`. Vor `npx playwright test --config tests/officeview/playwright.config.ts` den Frontend-Build mit `npm run build -- --outDir .local/office-browser/dist` erstellen.

## Dokumentprüfung für T11 und T14

Am 28.12.2026 wurden die folgenden Abläufe mit künstlichen Dateien in einer temporären Installation geprüft. Die acht Playwright-Fälle liefen in Chromium mit einem isolierten Frontend-Build auf 127.0.0.1, Port 18422. Die Chatantworten kamen aus einem lokalen Testdouble im Serverprozess. Das Double prüft die übergebenen Dokumentauszüge. Ausgehende Modellaufrufe waren gesperrt.

Die Texterkennung lief mit Tesseract 5.5.0 und den Sprachen Deutsch und Englisch. Die unabhängige Office-Prüfung verwendete LibreOffice 26.8.3.1. Die Tests starteten dafür kurzlebige Container aus dem bereits lokalen Abbild `chatbob-office:local` ohne Netzwerk, Host-Mounts oder Zugangsdaten. Das Dateisystem war bis auf einen temporären Arbeitsspeicher schreibgeschützt. Die Tests verwenden die Konvertierungsfunktion aus dem Worker-Abbild direkt über die Standardeingabe. Den produktiven Unix-Socket prüft der [Betriebstest](OPERATIONS-TESTS.md) separat.

## T11 · Die Antwort öffnet die bestätigte Zellversion

| Stand von Kosten.xlsx | Planung!B3 | Planung!C3 | Planung!D3 und Diagrammwert | Planung!D5 und Bericht!B1 |
| --------------------- | ---------: | ---------: | --------------------------: | ------------------------: |
| v1                    |          4 |      150 € |                       600 € |                   3.300 € |
| v2                    |          4 |      165 € |                       660 € |                   3.360 € |
| v3                    |          5 |      165 € |                       825 € |                   3.525 € |

1. Der Browser lud die echte XLSX, wählte C3, prüfte den Änderungsvorschlag und speicherte v2. Bei der Nachfrage nach den 60 € Mehrkosten verwies die Antwort auf C3 und B3.
2. Während der Browser die Änderung von B3 auf fünf Stück als Entwurf sicherte, hielt der Test die Speicheranfrage an. Ein Quellenklick löste die Warnung vor ungesicherten Änderungen aus. Der Abbruch behielt den Entwurf mit 3.525 € bei.
3. Nachdem der Entwurf gesichert war, öffnete der Quellenklick die bestätigte v2 mit 3.360 €. Über „Zur Datei und meinen Entwürfen“ erschien wieder der Entwurf mit 3.525 €. Er wurde als v3 gespeichert.
4. Beide Quellen aus der älteren Antwort öffneten erneut die historische v2 mit der jeweils markierten Zelle. Der Wechsel zurück zu v3 zeigte B3 mit fünf Stück. [Bild der markierten Zelle C3 in v2](screens/document-checks/historical-c3.png)
5. Eine weitere Datei enthielt mehr als 100 Fundstellen. Der Klick sprang direkt zu AA173 auf dem zweiten Blatt „Plan!West (2026)“, außerhalb des ersten Zeilen- und Spaltenfensters. Die gefilterte Fundstellenliste führte anschließend zu Übersicht!A104. Bei einem simulierten Berechtigungsentzug zeigte der nächste Klick den Serverfehler und keine zwischengespeicherte Tabelle. [Bild der Zelle AA173](screens/document-checks/late-cell.png)
6. LibreOffice öffnete die drei über die Test-API heruntergeladenen Arbeitsmappen und erzeugte jeweils ein PDF. Die Summen stimmten auf dem Planungs- und dem Berichtsblatt. Der [bestehende XLSX-Test](../tests/test_documents.py) kontrolliert zusätzlich Formeln, Diagramm, Wiederimport und den Versionskonflikt.

Der Server speichert für die Navigation pro Datei höchstens 512 Koordinaten mit insgesamt bis zu 16 KiB Koordinatentext. Eine nachweislich verwendete Auswahl erhält Vorrang. Ein Bereich wird nur dann als gemeinsame Auswahl geführt, wenn alle enthaltenen Zellen in den freigegebenen Auszügen vorkommen. Die Metadaten vergrößern den Modellprompt nicht. Die Oberfläche hebt im Antworttext erkannte Stellen aus dieser Liste hervor. Bei mehrdeutigen Zelladressen auf mehreren Blättern ist die explizite Blattangabe nötig. Eine Fundstelle zeigt die verwendete Quelle und enthält keine Bewertung der sachlichen Richtigkeit einer Modellantwort.

## T14 · Gescannte Seiten und echte Sichtprüfung

Die fünf Seiten der synthetischen Testdatei wurden zusätzlich mit Poppler gerendert und einzeln angesehen. Die PDF-Vorschau im Browser wurde mit dem Original und der Ausgabe von Tesseract abgeglichen.

| Seite | Sichtbares Original                                                      | Ergebnis                                                                           |
| ----- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| 1     | „Einkauf“ mit Einführung                                                 | Vorhandener PDF-Text blieb erhalten.                                               |
| 2     | Beleg 4518, Speicher, 4 × 165 EUR, Gesamt 660 EUR                        | Die Nummer, Menge und Beträge stimmten. Tesseract schrieb „4x 165 EUR“.            |
| 3     | „Abschluss“ mit Prüfhinweis                                              | Vorhandener PDF-Text blieb erhalten.                                               |
| 4     | Beleg 4519, Netzwerk, 1 × 300 EUR, Gesamt 300 EUR, Fußzeile „Blatt vier“ | Die Nummer, Menge und Beträge stimmten. Die Fußzeile blieb genau einmal erhalten.  |
| 5     | Leeres Blatt                                                             | Die Seite blieb als ungelesen gekennzeichnet und konnte einzeln wiederholt werden. |

Im Browser wurde für die Quellenprüfung eine dreiseitige Fassung ohne ausgewählte Seite an den Chat angehängt. Die Antwort nannte Seite 2. Der Quellenklick öffnete genau diese Seite der Version 1 mit hervorgehobener Vorschau, OCR-Kennzeichnung und daneben lesbarem Ergebnis. Beim Wechsel auf die erste Seite war der native Text sichtbar. [Desktop mit 1.440 Pixeln](screens/document-checks/ocr-source-1440.png) · [Mobile Ansicht mit 360 Pixeln](screens/document-checks/ocr-source-360.png)

Der Stapellauf der fünfseitigen Fassung rief die lokale OCR für die Seiten 2, 4 und 5 nacheinander auf. Der erneute Versuch betraf ausschließlich Seite 5. Maximal eine OCR-Anfrage war gleichzeitig offen. Ein zweiter Test stoppte nach Seite 2 und ließ die folgenden Scans unberührt. Auch das separate Belegbild blieb nach dem Schließen und erneuten Öffnen mit seinem OCR-Text verfügbar. [Ungelesene Seite und Wiederholung](screens/document-checks/blank-page.png)

Erkannte Texte liegen als versionierte Quellenanker neben den Originalbytes. Fehlende Leserechte, entzogene Bearbeitungsrechte und ein zwischenzeitlicher Versionswechsel verhindern die Anzeige beziehungsweise Speicherung. Bereits erkannte Seiten liefern beim Wiederaufruf den gespeicherten Stand. Der Suchindex der betroffenen Version wird nach erfolgreicher OCR verworfen. Die Volltextsuche nutzt dann die aktualisierten Anker. Kommentare, Markierungen, Drehungen und das Wiederherstellen eines älteren Stands behalten die Seitenzuordnung bei.

Die Erkennung schlägt textlose Seiten und Seiten mit höchstens 80 Zeichen sowie einem Rasterbild von mindestens 300 × 100 Pixeln vor. Das erfasst unter anderem Scans mit kurzer nativer Fußzeile. Umfangreiche Textüberlagerungen oder ungewöhnlich eingebettete Bilder können dieser Heuristik entgehen. OCR-Ergebnisse benötigen einen Sichtvergleich. Die Tests belegen die lesbaren Musterbelege und die Behandlung einer leeren Seite. Eine Genauigkeitsquote für beliebige Scans wurde nicht erhoben.

## T14 · Dateiannahme und Abweisung

| Testmaterial                                                                                                                                                                  | Beobachtung                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Beschädigte DOCX, verschlüsselte PDF                                                                                                                                          | HTTP 422 mit getrennter Fehlermeldung.                                                                                                   |
| XLSM                                                                                                                                                                          | HTTP 415 für das ausgeschlossene Format.                                                                                                 |
| XLSX mit inaktiver Makrokomponente                                                                                                                                            | HTTP 422 vor dem Öffnen im Office-Parser. Die Oberfläche empfahl eine makrofreie Kopie.                                                  |
| Einzelne Makrodeklarationen, Makroblätter, ActiveX-Markierung, verschachtelte Arbeitsmappe in PPTX, OpenDocument-Skripteintrag, VBA-Speichermarker in älteren Office-Formaten | Die Dateiannahme wies die Testfälle zurück.                                                                                              |
| Mehrere eingebettete Arbeitsmappen, zusammen über der Zahl erlaubter Bestandteile                                                                                             | HTTP 413 für das Gesamtpaket.                                                                                                            |
| Saubere ODS, XLS, ODT, DOC, ODP und PPT aus LibreOffice                                                                                                                       | Explizite Konvertierung in eine neue XLSX-, DOCX- oder PPTX-Kopie. Das jeweilige Original blieb bytegleich, die Kopie war wieder lesbar. |

Die [Testdatei](../tests/document_checks_fixtures.py) enthält einen deklarierten Makro-Inhaltstyp, eine echte OOXML-Verknüpfung auf `xl/vbaProject.bin` und einen dafür erzeugten inaktiven Compound-File-Speicher mit VBA-Verzeichniseintrag. Der Test enthält keinen ausführbaren Makrocode. Für die zurückgewiesenen Office-Proben blieben Speicher und Konvertierungsdienst unberührt. Der Test belegt die Erkennung dieser Bestandteile. Insbesondere bei historischen Binärformaten bleibt die Prüfung von Kopf- und Verzeichniseinträgen eine Vorprüfung. Die ausdrückliche Konvertierung im isolierten Worker bleibt erforderlich.

## Reproduktion

Vorausgesetzt sind die installierten Projektabhängigkeiten und für die letzten beiden Prüfungen das lokale Office-Abbild, Docker sowie der Playwright-Browser Chromium. Die Kommandos laufen im Projektverzeichnis in PowerShell.

```powershell
uv run --frozen pytest tests/test_document_checks.py tests/test_documents.py tests/test_knowledge.py tests/test_helpers.py tests/test_chat.py tests/test_csv_import.py tests/test_analysis.py tests/test_boundaries.py -q --tb=short
npx.cmd vitest run web/sourceLocations.test.ts
npx.cmd tsc --noEmit
uv run --frozen python -m tests.document_checks_office
npx.cmd vite build --outDir .local/document-checks/dist --logLevel warn
npx.cmd playwright test --config tests/test_document_checks_ui.config.ts --reporter=list
```

Der dokumentierte Lauf ergab 66 bestandene Python-Tests einschließlich elf neuer Dokumenttests, drei bestandene Tests zur Zuordnung von Quellen und acht bestandene Browserabläufe. Die [Browserprüfung](../tests/test_document_checks_ui.spec.ts) legt neue Bildschirmbilder unter `.local/document-checks/` ab. Der [separate LibreOffice-Lauf](../tests/document_checks_office.py) prüft den XLSX-Export und die sechs Import-Kontrollfälle. Die [Backend-Tests](../tests/test_document_checks.py) prüfen zusätzliche Fälle wie einen Rechteentzug während laufender OCR und die Behandlung unlesbarer oder zu großer OCR-Ausgaben.
