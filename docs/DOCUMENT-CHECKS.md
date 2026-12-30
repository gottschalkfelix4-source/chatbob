# Dokumente und Vorschau

## Rechentabellen

Für einen ersten Versuch diese Nachricht in einem neuen Chat senden.

> Erzeuge eine Datei „Kosten.xlsx“ mit dem Blatt „Planung“. Spalten A bis D sind Posten, Menge, Einzelpreis und Gesamt. Trage Server mit 2 × 1.200 €, Speicher mit 4 × 150 € und Netzwerk mit 1 × 300 € ein. D2 bis D4 enthalten jeweils Menge mal Einzelpreis, D5 summiert D2 bis D4. Ein zweites Blatt „Bericht“ verweist auf D5. Ein Säulendiagramm verwendet die drei Einzelposten.

1. Die Vorschau zeigt abgeschlossene Zeilen und die laufende Summe. Kontrolliere die Eingaben, insbesondere Zahlen aus dem Modell. Im fertigen Beispiel stehen 3.300 € in Planung!D5 und Bericht!B1. Chatbob erzeugt die Formeln aus den geprüften Spalten und liest die gespeicherte Arbeitsmappe erneut ein.
2. Klicke auf D3 und wähle **Zellbezüge anzeigen** neben der Formelzeile. Dort erreichst du Menge und Einzelpreis sowie die davon abhängige Summe. Bei nicht auswertbaren Formeln fehlen diese Verknüpfungen. Der Sprung zu einer Zelle läuft lokal.
3. Ändere den Einzelpreis für Speicher von 150 auf 165 und speichere eine neue Version. Vergleiche die Summe mit der vorigen Version und frage „Warum sind das 60 Euro mehr?“. Bei einem eindeutig belegten Einzelunterschied zeigt Chatbob den Rechenweg mit den Zelladressen. Vier Stück kosten jeweils 15 € mehr. Bei mehreren möglichen Ursachen entfällt diese Zuordnung.
4. Ergänze im Chat zwei weitere Posten mit Mengen und Einzelpreisen. Prüfe den Vorschlag vor der Übernahme. In einer erkannten Rechentabelle passen sich Zeilenformeln, Summenbereich, Berichtsverweis, Filter und zugehöriges Diagramm gemeinsam an. Die frühere Version bleibt erhalten. Bei mehrdeutigem Aufbau oder überschriebenen Formeln kann die Erweiterung blockiert sein.

**Einfügen und Kopieren.** Markiere in einer XLSX- oder CSV-Tabelle eine Zielzelle und füge einen rechteckigen, mit Tabulatoren getrennten Textblock ein. Nutze Strg bzw. ⌘ mit C und V außerhalb des Zelltexteditors. Das Einfügen umfasst höchstens 250 Zellen und 100.000 Zeichen und zählt zum Änderungslimit des Entwurfs. Entferne aktive Filter zuerst. Enthält das Ziel geschützte Formeln, bleibt der ganze Block unverändert. Eingefügte Formelausdrücke werden als Text behandelt. Die zusammenhängende Eingabe lässt sich im offenen Editor in einem Schritt rückgängig machen.

### Welche Werte gehen in die Summe ein?

Gib bei mehreren ähnlich aufgebauten Blättern das gewünschte Blatt und den Bereich an. Eine Gesamtsumme am Ende der Spalte darf nicht ein zweites Mal in die Summe einfließen. Kann Chatbob den Bereich, eine schon enthaltene Summe oder die Einheit nicht eindeutig zuordnen, fehlt die lokale Bestätigung. Kontrolliere in diesem Fall die Zellen, bevor du eine Zahl aus dem Antworttext übernimmst.

| Eingabe | Auswertung in der Rechentabelle |
|---|---|
| `1200`, `1200,00`, `1.200,00` oder `1,200.00` | 1.200 |
| `1.200 €`, `EUR 1.200` oder `1.200` in einer eindeutig als Euro bezeichneten Preisspalte | 1.200 € |
| `$1,200` oder `1,200 USD` | 1.200 US-Dollar |
| `1.200` oder `1,200` ohne Währung | Mehrdeutig. Für 1.200 bitte `1200` eingeben. |
| Eine Zeile ohne Zahl oder eine andere Währung im selben Summenbereich | Die Berechnung erfordert eine Korrektur. |

Beim normalen Tabellenexport bleibt ein mehrdeutiger Wert als Text erhalten. Für die automatischen Formeln prüft Chatbob die ganze Spalte. Eine Menge wird unabhängig von der Währung der Preisspalte geprüft. Weitere eigenständige Datentabellen bleiben auf eigenen Blättern. Erläuternde Absätze erzeugen bei dieser Berechnung kein zusätzliches Tabellenblatt.

**Grenzen.** Automatische Rechentabellen unterstützen klare Mengen- und Einzelpreisspalten oder die ausdrücklich gewünschte Summe einer Wertespalte. Eine erkannte Tabelle darf höchstens 20.000 Zellen, ein Diagramm höchstens 2.500 Posten enthalten. Ein unverändert wieder hochgeladener eigener Privatdownload kann über den Dateiinhalt erkannt werden. Die frühere Versionsgeschichte wird dabei nicht übernommen. Ein Upload bleibt am Eingabefeld, bis du die Datei öffnest oder einen Bearbeitungsauftrag sendest.

Die [Tests mit echten XLSX-Daten](../tests/test_calculated_books.py) und der [unabhängige LibreOffice-Lauf](../tests/independent.py) prüfen Formeln, gespeicherte Werte, Änderungen und erneuten Import. Für eine unabhängige Prüfung unter PowerShell im Projektverzeichnis ausführen.

```powershell
docker build -t chatbob-office:check -f deploy/office.Dockerfile .
$env:TEST_CHATBOB_OFFICE_IMAGE = "chatbob-office:check"
uv run --frozen pytest -q tests/test_calculated_books.py
uv run --frozen python -m tests.independent
uv run --frozen python -m tests.browser_matrix documents liveoffice
```

## Änderungen prüfen und Versionen vergleichen

1. Öffne beim fertigen Vorschlag **Änderungen prüfen** im Chat oder **Auswahl** in der Tabelle. Auf kleinen Bildschirmen zeigt das Symbol mit dem Plus- und Minuszeichen dieselbe Ansicht. Während des Live-Streams ist der Entwurf schreibgeschützt.
2. Wähle die gewünschten Gruppen. In einer leeren Excel-Kundenvorlage kannst du beispielsweise **Keine auswählen** und anschließend nur die Zeilen 4 und 6 markieren. Das Stiftsymbol öffnet die Korrektur. Bestätige den Wert mit dem Häkchen oder Enter, bei Absätzen mit Strg+Enter. Escape bricht die Eingabe ab. Während eine Korrektur offen ist, bleibt **Annehmen** gesperrt.
3. Die Vorschau berechnet die Auswirkungen der Auswahl neu. Wenn eine geänderte Formel auf ebenfalls geänderte Zellen verweist, gehören sie zusammen. Das gilt auch über mehrere Blätter hinweg. Bei unklaren Abhängigkeiten verlangt der Server die gemeinsame Übernahme. Neue Bezüge in einer manuellen Formelkorrektur können weitere Ziele erfordern.
4. **Rückgängig** und **Wiederholen** ändern die Auswahl im geöffneten Entwurf. Auf **Entwurf gesichert** warten, bevor du schließt. Dauerhafte Dateien behalten die Auswahl einschließlich übernommener Korrekturen an ausgewählten Zielen. Die Rückgängig-Liste, abgewählte Korrekturen und temporäre Entwürfe bleiben nur in der geöffneten Ansicht.
5. Prüfe die Zusammenfassung unter **Annehmen**. Erst **Version speichern** übernimmt die Auswahl und verwirft den übrigen Vorschlag. Bei einem anderen Bearbeitungsstand im zweiten Fenster neu laden. **Neu anfragen** verwirft nach Rückfrage den Vorschlag samt Korrekturen und legt die gespeicherte Datei in den Chat. Du formulierst und sendest die nächste Anfrage selbst.

Unter **Versionen → Versionen vergleichen** zwei gespeicherte Stände wählen. Die Pfeile tauschen die Richtung. Der Vergleich lädt die beiden Leseansichten ohne Modellaufruf. Er zeigt Inhalte und ausgewählte Formatmerkmale von Tabellen, Dokumenten, Folien und Texten. Das Ergebnis ist auf 120 Unterschiede und bei Textdateien auf 20.000 Zeilen begrenzt. Für das genaue Seitenlayout die jeweilige Druckansicht verwenden. PDF-Dateien haben keinen Inhaltsvergleich.

Tests für Auswahl, konkurrierende Fenster und Formelbezüge laufen mit `uv run --frozen pytest -q tests/test_review.py`. Die Browserprüfung im folgenden Abschnitt deckt auch das Korrigieren, Wiederöffnen, Verwerfen und Vergleichen ab.

## Dateien im Chat

Eine hochgeladene Datei erscheint als Anhang über der Eingabe. Das gilt auch beim Einfügen und beim Ablegen mit der Maus. Zum Öffnen auf den Dateinamen klicken oder ihn mit Tab und Enter auswählen. Ein zusätzliches Dokument lässt die gerade geöffnete Datei, den Chattext und ungespeicherte Eingaben an Ort und Stelle. Das Kreuz entfernt den Anhang aus der nächsten Nachricht. Bei einem fehlgeschlagenen Upload stehen Wiederholung und **Ohne diese Datei** zur Wahl.

Für einen eindeutigen Änderungsauftrag an einen einzelnen eigenen, bearbeitbaren Anhang kannst du direkt losschreiben. Achte auf den Hinweis **Bearbeiten** vor dem Senden. Bei mehreren Anhängen die gewünschte Datei öffnen und die Bearbeitung über die Auswahl starten.

Sobald Chatbob eine Datei erstellt oder eine Änderung vorschlägt, öffnet sich rechts die Live-Ansicht. Du kannst zoomen, die Ansicht vergrößern und den Trennbalken verschieben. Wenn du selbst scrollst, bleibt die Leseposition erhalten. Auf dem Handy wechselt man zwischen **Chat** und **Datei**. Schließen lässt die Erstellung weiterlaufen. Über **Live-Entwurf öffnen** kannst du wieder einsteigen. **Stoppen** bricht den Auftrag ab. Unter **Einstellungen** lässt sich **KI-Entwürfe und erstellte Dateien automatisch öffnen** ausschalten. Die Einstellung gilt nur für Ergebnisse. Uploads bleiben immer zu.

Die schreibgeschützte Vorschau zeigt abgeschlossene Zeilen oder geprüfte Änderungen. Je nach Inhalt siehst du einen Ausschnitt mit bis zu zehn Datenzeilen und acht Spalten, zehn Textabschnitten oder drei Folien. Eine sehr schnelle oder am Stück übertragene Antwort kann direkt zur fertigen Datei führen. Endgültiges Layout, Diagramme, Quellenanhänge und leere Eingabezeilen der Vorlage entstehen beim Export. Die Karte im Chat öffnet die ursprüngliche Version.

### Gestaltung und Inhalt per Folgeauftrag ändern

Schreibe nach dem Erstellen einer Excel-, Word- oder PowerPoint-Datei zum Beispiel „Mach die Formatierung schön“. Chatbob zeigt die neue Gestaltung als Vorschlag für die gesamte Datei. Bei einem reinen Gestaltungsauftrag darf das Modell nur ein Farbschema auswählen. Inhalte und Formeln bleiben erhalten. Die fertige Gestaltung siehst du nach der Prüfung in der Vorschau.

Mit „Ändere die Menge für Papier auf 18 und mach das Layout grün“ kannst du beide Änderungen in einem Schritt anfordern. Unter **Änderungen** lässt sich die Gruppe **Formatierung** getrennt von den Werten annehmen oder abwählen. Ohne Bereichsangabe gilt die Gestaltung für die gesamte Datei. Zur Auswahl stehen Blau, Grün, Schiefergrau, Violett, Orange, Rot und Petrol.

Übernimm den Vorschlag mit **Annehmen** und **Version speichern**. Der nächste Folgeauftrag nutzt die gespeicherte Version. Wenn mehrere Dateien infrage kommen, öffne zuerst die gewünschte Datei. CSV und TSV können Werte speichern, aber keine Farben.

### Nur eine Auswahl gestalten

Markiere in Excel zum Beispiel **Planung!B3:D3**, in Word eine Textstelle oder in PowerPoint ein Textfeld. Öffne **Aktionen zur Auswahl → Gestaltung wählen**. Kontrolliere **Anwenden auf**, wähle eine Farbe und klicke **Vorschau erstellen**. Bei Auswahl einer Farbe erscheint zunächst ein Entwurf. Mit **Rückgängig** lässt sich die Gestaltung wieder entfernen. Beim Speichern zeigt der Vergleich das tatsächliche Ziel.

Für einen Vorschlag im Chat wähle **Auswahl mit KI gestalten**. Ein Beispiel ist „Hebe nur die markierte Zelle in Grün hervor.“ Bei einer reinen Gestaltung bekommt das Modell für diesen Auftrag die Referenz auf die Datei und die Markierung. Frühere Nachrichten im selben Gespräch können bereits Inhalte enthalten. Chatbob erzeugt die Gestaltung lokal und prüft beim Wiederöffnen auch die benachbarten Inhalte. Wenn die Auswahl nicht unterstützt wird, bleibt die Datei unverändert.

| Datei | Umfang |
|---|---|
| XLSX | Zusammenhängender Bereich mit bis zu 250 Zellen. Nur belegte Zellen erhalten die neue Gestaltung. Verbundene Zellen können die Bearbeitung verhindern. |
| DOCX | Einfacher Absatz oder markierte Zeichen in einem Absatz, auch innerhalb einer Tabellenzelle. Bereits besonders formatierte oder geschützte Inhalte können die Auswahl einschränken. |
| PPTX | Ein geeignetes Textfeld. Andere Objekte, Bilder und der Hintergrund bleiben erhalten. |

**Welche Inhalte erhält das Modell?** Beim gezielten Bearbeiten sendet Chatbob aus dem aktuellen Dateistand die markierten Zellen, den ausgewählten Absatz, das gewählte Folienobjekt oder die markierten Zeichen. Beim reinen Gestalten genügen die Angaben zum Ziel. Ein Auftrag für eine ganze Datei, eine Lesefrage und der bisherige Gesprächsverlauf können weitere Inhalte enthalten. Wenn das Modell den Kontext einer Überschrift oder Nachbarzelle braucht, beziehe sie bewusst in die Anfrage ein.

### Excel-Regel für einen Schwellenwert

Markiere **Planung!D2:D4** und öffne **Format → Bedingte Formatierung**. Auf dem Handy findest du **Format** unter **Tabellenwerkzeuge**. Wähle **größer als**, gib **625,50** ein und wähle Grün. Im Ausgangsbeispiel trifft das auf D2 zu. Erhöhst du anschließend C3 auf 165 €, wird auch D3 mit 660 € grün.

Die Trefferzahl im Dialog bezieht sich auf den geöffneten Stand. Mit **Vorschau erstellen** prüft Chatbob die Arbeitsmappe. Nach **Version speichern** enthält die XLSX eine native Regel. Du kannst im selben Dialog die Regel ändern oder entfernen. Die darunterliegende Zellgestaltung bleibt erhalten.

Unterstützt werden sechs Zahlenvergleiche und vier Farben. Dezimalzahlen, Eurobeträge und Prozentangaben sind möglich. Eine Regel darf bis zu 20.000 Zellen umfassen. Pro Blatt gelten höchstens 64 Regeln und insgesamt 120.000 geprüfte Zellen. Die Bereiche neuer Regeln dürfen sich nicht überschneiden. Leere Felder und Text bleiben ausgenommen. Formelfehler und ungeprüfte Ergebnisse zählen gesondert. Komplexe Fremdregeln musst du in Excel überprüfen.

**Im Chat oder per Sprache.** Markiere den Bereich und schreibe „Hebe im markierten Bereich Werte über 625,50 € grün hervor.“ Auf einem schmalen Bildschirm öffne **Aktionen zur Auswahl → Auswahl mit KI gestalten** und ersetze den vorgeschlagenen Satz. Prüfe vor dem Senden den eingeblendeten Zellbereich. Im Sprachchat kannst du den [erkannten Text vor dem Senden korrigieren](VOICE.md#den-erkannten-text-vor-dem-senden-prüfen).

Pro Auftrag kannst du für die Auswahl eine neue Regel mit einem Vergleich, einer Zahl und einer Farbe anlegen. Zur Wahl stehen Grün, Blau, Orange und Rot. Fehlt die Farbe, kann das Modell eine davon vorschlagen. Chatbob prüft Zahl, Vergleich, Bereich und eine vorgegebene Farbe. Der Auftrag selbst benötigt keine Zellwerte. Frühere Nachrichten im Gespräch können bereits Inhalte enthalten. **Im Dokument ansehen** zeigt die Wirkung. **Verwerfen** lässt die bisherige Fassung bestehen. Zum Ändern oder Entfernen einer vorhandenen Regel nutze **Format → Bedingte Formatierung**.

Schreibe Beträge vollständig aus, zum Beispiel **100.000** auf Deutsch oder **100,000** auf Englisch. Bei Abkürzungen wie **100k** oder einer Promilleangabe kann Chatbob keine sichere Regel erstellen. Im Vergleich steht der normalisierte Dezimalwert, für **20 %** also **0,2**.

### Eine Berechnung bis zu ihren Eingaben verfolgen

Wähle die Gesamtsumme oder **Bericht!B1** und öffne **Rechenweg anzeigen**. Der Weg führt über **Planung!D5** und **D3** bis zu **B3** und **C3**. Bei mehr als 20 Bezügen kannst du weiterblättern. Eine Adresse öffnet die Zelle im passenden Blatt. Über die Eingaben eines Zwischenergebnisses gelangst du eine Stufe tiefer.

Bei der Rückfrage „Warum sind das 60 Euro mehr?“ zeigt **Lokal nachgerechnet** eine eigene Rechnung aus den gespeicherten Versionen. Das Modell formuliert die Antwort. Bei einer eindeutig belegten Differenz bekommt es für die enge Rückfrage die relevanten Zellen und die Rechnung. Das kann auch die Menge neben dem markierten Preis umfassen. Für eine allgemeine Frage gelten die normalen Regeln zur Auswahl von Quellen. [Beispiel mit einem lokal laufenden Modell](screens/selection/model-reply-1440.png)

Im Entwurf siehst du die Unterschiede zum gespeicherten Stand. Beim Öffnen aus einer [Aufgabe](TASKS.md#eine-markierung-überwachen) vergleicht Chatbob mit der zuvor geprüften Fassung, auch wenn zwischen den beiden Läufen mehrere Versionen entstanden sind. Die Ansicht zeigt die von der lokalen Berechnung erfassten Bezüge. Bei unbekannten Formeln oder fehlenden Bezügen steht kein vollständiger Rechenweg zur Verfügung.

### In derselben Excel-Datei weiterarbeiten

Bei einer Rückfrage zu einer neuen Fassung kontrolliere den Verweis auf die Datei und Version. Die [Browserprobe mit Qwen3](WORKDAY.md#rückfrage-nach-dem-manuellen-speichern) überprüfte diesen Verweis auch mit einer gleichnamigen Kopie der vorigen Version in der Bibliothek. Der „aktuelle Stand der Datei“ löst im automatischen Modus für sich keine Websuche mehr aus.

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

## Unabhängige Prüfung der Exporte am 30. Dezember 2026

Für T10 bis T12 haben zwei getrennte Prüfungen die heruntergeladenen Dateien mit anderen Programmen geöffnet. Alle Eingaben stammten aus synthetischen Konten.

| Prüfobjekt | Ergebnis |
|---|---|
| Excel 16.0 unter Windows | Nach vollständiger Neuberechnung stimmten Planung!D5 und Bericht!B1 in allen drei Ständen mit 3.300 €, 3.360 € und 3.525 € überein. Formeln und Diagramm blieben erhalten. |
| Zwei Arbeitsmappen mit Schwellenregel | Excel zeigte zuerst D2 und nach der Preisänderung zusätzlich D3 grün an. D4 blieb unverändert und die feste Farbe von B3 erhalten. |
| Word 16.0 unter Windows | Im Satz war genau das Wort „Server“ hinterlegt. Bild und Tabelle blieben vorhanden. |
| PowerPoint 16.0 unter Windows | Nur das ausgewählte Textfeld auf Folie 3 erhielt die neue Farbe. Der Text blieb editierbar, die Notizen waren weiter vorhanden. |
| LibreOffice ohne Netzwerk | Zwölf Ausgabedateien ließen sich in PDF umwandeln. Textauszüge und gerenderte Seiten bestätigten die Summen und die Position der Farben. Der erneute Upload erzeugte eine eigene Arbeitsmappe. |

Der [Windows-Test](../tests/office_desktop.py) erzeugt seine Dateien jeweils neu in einem temporären Verzeichnis. Er prüft die gespeicherten Inhalte über die [Office-Schnittstellen](../tests/office_desktop.ps1) und vergleicht die Dateien danach byteweise. Alle sieben Prüfdateien blieben unverändert. Die Tests ersetzen keine Sichtprüfung mit eigenen Vorlagen, Schriften und Druckeinstellungen.

Schließe vor dem jeweiligen Windows-Test das betreffende Office-Programm. Bei einer laufenden Sitzung bricht der Test ab. Die [LibreOffice-Prüfung](../tests/independent.py) nutzt ein lokales Docker-Image. Für die separate Vorschau lässt es sich unter einem eigenen Testnamen bereitstellen.

```powershell
uv run --frozen python -m tests.office_desktop Excel
uv run --frozen python -m tests.office_desktop Word
uv run --frozen python -m tests.office_desktop PowerPoint
docker image tag chatbob-vorschau-office:local chatbob-office:probe-auswahl
$env:TEST_CHATBOB_OFFICE_IMAGE = 'chatbob-office:probe-auswahl'
uv run --frozen python -m tests.independent
Remove-Item Env:TEST_CHATBOB_OFFICE_IMAGE
```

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
## Weiterarbeiten, Auswahl und parallele Bearbeitung ab 0.7.0

Nach einer eindeutigen Dateierstellung genügt ein Änderungswunsch im selben Chat. Chatbob zeigt **Bearbeiten** oder **Lesen** mit Dateiname, Bezug und Version. Auch nach einer Rückfrage kann es dieselbe Arbeitsmappe, Präsentation oder dasselbe Textdokument weiterverwenden. Bei mehreren Ergebnissen nennst du das Format oder wählst die Datei aus. Ein entfernter Bezug bleibt im wiederhergestellten Nachrichtenentwurf entfernt. Ein Projekt, ein fremder Chatbeitrag, ein schreibgeschützter Quellenstand oder eine offene Bearbeitung kann die automatische Wahl verhindern.

Im Word-Editor oder im Textfeld einer Folie eine Zeichenfolge markieren und **Mit KI bearbeiten** oder **Im Chat fragen** wählen. Die Positionsangabe zählt Zeichen ab eins. Aus dieser Datei enthält die neue Anfrage nur die markierte Passage. Der übrige Chatverlauf kann weiterhin frühere Inhalte enthalten. Chatbob prüft den Originaltext gegen die gespeicherte Version und setzt das Ergebnis lokal wieder ein. Im Vergleich siehst du den ganzen betroffenen Absatz. In Excel gilt die Auswahl für ein Rechteck bis zu 250 schreibbaren oder 512 gelesenen Zellen. Zuvor leere Zellen sind darin ausdrücklich adressierbar. Kontext für die Tabelle kann weitere Zeilen enthalten.

Bei parallelen Eingaben **Änderungen vergleichen und zusammenführen** wählen. Prüfe bei gleicher Zielstelle die Werte beider Fenster. Ohne Entscheidung entsteht kein gemeinsamer Entwurf. Nach dem Zusammenführen ist zum Anlegen einer Version weiterhin **Speichern → Version speichern** nötig. Beim erneuten Öffnen lässt sich ein älterer Entwurf über den Hinweis auf seine frühere Basis wieder aufrufen. Bei Strukturänderungen, Wiederherstellen, Formatwechseln und nicht unterstützten Inhalten bietet sich eine separate Kopie an. Veraltete KI-Vorschläge lassen sich mit der aktuellen Datei neu planen. Diese Aktion verwirft nach Bestätigung den früheren Vorschlag und legt den neuen Bezug in die Eingabe. Sie sendet keine Nachricht.

Zeilen oder Spalten lassen sich in Arbeitsmappen mit einfachen A1-Formeln, Blattverweisen, unterstützten Diagrammen, einfachen Dropdowns und numerischer bedingter Formatierung einfügen. Pro Version sind bis zu 16 Einfügungen möglich. Indirekte Bezüge, benannte Bereiche, strukturierte Tabellen, Pivotberichte, verbundene Zellen auf dem Zielblatt und komplexe Diagramme können den Vorgang blockieren. Beim Sortieren bleiben die Kopfzeile eines einfachen Autofilters und die Zuordnung der markierten Spalten erhalten. In der Beispielmappe kannst du **Planung!A2:D4** nach Spalte D sortieren. Chatbob hält die zeilenweisen Formeln, die Gesamtsumme und die zusammengehörigen Diagrammdaten konsistent. Teilbereiche und uneinheitliche Bezüge können eine Sortierung verhindern.

Die Prüfungen in [Arbeitsmappe](../tests/test_sheet_structure.py), [Auswahl](../tests/test_office_selection.py), [Konflikte](../tests/test_document_merge.py) und [Live-Ansicht im Browser](../tests/liveoffice/flows.spec.ts) nutzen künstliche Dateien und Testkonten. In der Kostenmappe verschieben zwei Einfügungen die Summenzelle nach E6. Nach Ergänzung von zwei Kabeln à 10,50 € ergeben Planung und Bericht 3.321 €. Im separaten Konflikttest ergeben fünf Speicher zu je 165 € mit den übrigen ursprünglichen Posten 3.525 €.

## Entwurf beim Tippen und Verbindungsausfälle

Die aktiven Textfelder für Absätze, Folienobjekte, Notizen, Quelltext, Zellen und Formeln sichern nach 380 ms Schreibpause. Bei längeren ununterbrochenen Eingaben beginnt spätestens nach 2,2 Sekunden ein Sicherungsversuch. Eine zusammenhängende Eingabe im selben Feld bildet einen Schritt für Rückgängig. Escape nimmt sie zurück. Beim Wechsel in ein anderes Feld wird die noch ausstehende Eingabe sofort verarbeitet. Eine verspätete Vorschau darf den Cursor und die neuere Eingabe nicht versetzen.

**Woran du die Sicherung erkennst.** Sobald du nach einem gesicherten Stand wieder tippst, verschwindet „Entwurf gesichert“. Erst nach Bestätigung der aktuellen Fassung erscheint der Hinweis wieder. Der Entwurf lässt die Nummer der gespeicherten Dateiversion unverändert. Erst die ausdrückliche Übernahme erzeugt die neue Version.

In der [Browserprüfung](../tests/liveoffice/flows.spec.ts) wurde die zweite Sicherung absichtlich angehalten. Bei Word-Text und PowerPoint-Notizen stand während dieser Zeit der erste Text auf dem Server. Der Benutzer konnte weiter tippen, ohne eine falsche Bestätigung zu sehen. Nach Freigabe enthielt der Server den vollständigen zweiten Text. Der Cursor blieb an derselben Stelle und Escape machte die Eingabe rückgängig. Alle zwölf Prüfungen zu Schreibpausen und verlorenen Speicherantworten bestanden in Chromium, Firefox und WebKit unter Windows.

Bei „Offline“ oder „Nicht gesichert“ das Fenster offen lassen. Die Rückkehr der Verbindung löst eine neue Entwurfsprüfung aus. Ein expliziter Wiederholungsversuch ist ebenfalls möglich. Bei einer verlorenen Bestätigung darf Chatbob den Versionsnachweis des Servers nur für eine vollständig identische eigene Fassung übernehmen. Unterschiedliche Bearbeitungen erfordern weiterhin einen Abgleich. Temporäre Dateien bleiben bei der Bearbeitung auf das geöffnete Fenster beschränkt. Ein Seitenwechsel vor der Rückmeldung „Entwurf gesichert“ kann auf Geräten ohne zuverlässige Schließwarnung Arbeit kosten.

## Formattreue beim Speichern

Bei DOCX und PPTX prüft Chatbob u. a. die ursprünglichen Mediendaten, Diagrammteile, Formatvorlagen und Layouts. Für Word kommen Seiten- und Tabellenstruktur, Kommentare, Nummerierungen, Inhalte und geschützte Felder hinzu. Bei einem Absatz mit Hyperlink kann umgebender Text geändert werden, sofern der Link dabei unverändert bleibt. In Präsentationen werden Folienkennungen, Reihenfolge, Seitenverhältnis, Masterbezug, Notizen und unveränderte Objekte verglichen. Beim Duplizieren einfacher Folien bleiben Bildzuschnitt und Notizen erhalten. Mehrzeilige Änderungen erhalten gemeinsame Anfangs- und Schlussabsätze.

Für Excel werden die erneut gelesenen Zellwerte, Typen, Formate, Kommentare und Links mit der Arbeitskopie sowie Formel- und Diagrammbezüge mit dem Änderungsplan verglichen. Signierte Office-Dateien, geschützte Word-Dokumente, komplexe Excel-Objekte und animierte Präsentationen haben nur eine Leseansicht, sofern die Dateiannahme sie zulässt. Für Textdateien bleiben der gewählte Zeichensatz und eine vorhandene UTF-8-Kennung erhalten. Die [Gegenproben](../tests/test_office_fidelity.py) verändern absichtlich ein Bild, Tabellen- und Seitenmerkmale, Folienreihenfolge und Datenbereiche. Kritische Abweichungen verhindern eine neue Version. Eine vollständige visuelle Übereinstimmung mit jeder Office-Version und jeder installierten Schrift lässt sich daraus nicht ableiten.

## Word und formatierter Text

Im DOCX-Editor führt die Gliederung zu den Überschriften. Für Fett, Kursiv, Unterstreichen und einen Link den gewünschten Text markieren. Die Absatzausrichtung gilt für die ganze Zeile. Im Haupttext und in Tabellen lassen sich bis zu 4.000 Zeichen pro Kommentar einfügen. Vorhandene Kopf- und Fußzeilen bleiben nach Abschnitt und Seitenvariante getrennt. Zusammengeführte Zellen zeigen den Text am Ursprung der Zelle. Neue Tabellen können leer oder mit tabulatorgetrennten Werten entstehen, bis zu 100 Zeilen und 30 Spalten.

Die Bearbeitung schützt Felder und bereits verlinkte Bereiche. Bei unklarer Zuordnung oder einem abweichenden Ausgangstext hält das Speichern an. Die [Word-Tests](../tests/test_word_content.py) lesen die gespeicherte Datei erneut und prüfen unter anderem Kommentaranker, Formatwechsel und Tabellen. Für den Umbruch ist die Druckansicht maßgeblich.

## Zeilen sortieren und einfügen

Für Excel ganze Datensätze markieren, aktive Ansichtsfilter entfernen, **Sortieren** wählen und die Schlüsselspalte kontrollieren. Die Filterkopfzeile steht außerhalb der sortierten Daten. Bei einfachen zeilenweisen Formeln bleibt der Bezug zur jeweiligen Zeile erhalten. Die Bearbeitung stoppt unter anderem bei versteckten Daten, unvollständigen Bezügen, gemischten Formelmustern oder einem Diagramm, das nur einen Teil des markierten Bereichs umfasst. Zeilen und Spalten lassen sich in geeigneten Blättern einfügen. Die [Strukturtests](../tests/test_sheet_structure.py) prüfen auch Verweise in anderen Blättern, Filterbereiche und Diagramme nach dem erneuten Öffnen. Für getrennte Textspalten siehe [CSV und TSV](CSV.md).

## Diagramme in Excel

Ein sichtbares Diagramm anklicken und über die Titelzeile umbenennen oder den Diagrammtitel mit „Mit KI bearbeiten“ ändern lassen. „Im Chat fragen“ stellt den Diagrammbezug her. Der Titel eines einfachen Diagramms hat eine eigene Adresse, zum Beispiel `Planung!Diagramm 1`. Für eine Titeländerung prüft Chatbob den ursprünglichen Wortlaut und die ausgewählte Version. Beim Modellaufruf werden höchstens drei Reihen mit jeweils 16 Beispielwerten je Diagramm beschrieben. Für vollständige Berechnungen die Daten der Arbeitsmappe verwenden.

Die Vorschau unterscheidet Balken, Säulen, positive Kreisanteile und Linien. Bei mehr als 40 Werten ist die Grafik ein Ausschnitt. Die aufklappbare Datentabelle zeigt alle Werte der unterstützten Reihe. Für andere Diagrammtypen oder eine genaue Darstellung der Druckseite die Druckansicht verwenden. Verknüpfte oder aufwendig formatierte Diagrammtitel bleiben gegen Textänderungen geschützt.

## Folien und Objekte ab 0.7.0

- Wähle eine Folie über die Miniatur. Ziehe sie an die gewünschte Position oder verwende die beiden Pfeile. **Neue Folie** nutzt das aktuelle Layout. Über das Feld daneben kannst du vorher ein anderes Layout desselben Masters wählen.
- Wähle ein Objekt auf der Bühne oder über **Folienobjekt**. Das Auswahlfeld erreicht auch verdeckte Elemente. Ziehe ein Objekt mit der Maus oder nutze die Pfeile unter der Folie. Bei Text, Bildern und Diagrammen kannst du die Größe schrittweise ändern. Verschieben und Skalieren sind auf die Folienfläche begrenzt. Ein Überlappungshinweis ist ein Prüfhinweis und keine Garantie für die endgültige Textdarstellung.
- **Mehr** bietet Tabellen aus der Zwischenablage mit Tabulatoren oder Semikolon als Trennzeichen. In einer Tabelle genügt ein Klick auf eine Zelle. Du kannst direkt schreiben, einen Ausschnitt markieren oder **Mit KI bearbeiten** wählen. Bei verbundenen Zellen ist der Ursprung auswählbar. Auf der Bühne werden einfache Raster gezeichnet. Vor Weitergabe die Druckansicht kontrollieren.
- **Diagramm einfügen** erzeugt ein editierbares Balkendiagramm mit eingebetteter Excel-Datei und bis zu zwölf Werten. Klicke im ausgewählten Diagramm unter der Folie auf eine Zahl. Die Änderung aktualisiert sowohl die Datenreihe als auch die passende Excel-Zelle. Prozentwerte stehen als Bruchteile in der Tabelle. Bei einer komplexen, geschützten oder abweichenden Datenquelle kann Chatbob die Zahlen nur anzeigen. Externe Quellen werden nicht aktualisiert.
- **Präsentieren** unterstützt Pfeiltasten, Bild auf und ab, Pos1 und Ende sowie Vollbild in unterstützten Browsern. Die Bildschirmpräsentation verwendet den strukturierten Folieninhalt. Für den Satz der gespeicherten Version gibt es die getrennte Office-Druckansicht.

`tests/test_slide_objects.py` prüft unter anderem die Datenreihe und ihre eingebettete Arbeitsmappe mit separaten Lesern, Masterzugehörigkeit, Notizen und zwei neue Folien mit geänderter Reihenfolge in einem Entwurf. Die Testdatei „Einkauf.pptx“ enthält auf der dritten Folie eine Tabelle mit der Angabe „12 Pakete“. Die isolierte Modellanfrage enthält nur die markierte Zelle. Die Änderung auf „14 Pakete“ erhält Nachbarzelle, Schrift und Notizen. Der Test läuft auch mit einem freigegebenen echten Modell über `tests/test_live.py::test_live_powerpoint_cell`. Die Browserfälle in `tests/test_document_checks_ui.spec.ts` nutzen dafür einen lokalen Testdienst bei 1440 und 360 Pixeln.

## Befehle zur Auswahl

Der kleine Pfeil neben **Mit KI bearbeiten** bietet zum gewählten Inhalt passende Formulierungen an. Eine vorhandene Eingabe bleibt stehen. Erst Senden startet den Auftrag. Beim Erklären bleibt die Datei eine Lesequelle. Ein korrigierter Text, eine geänderte Formel oder ein neuer Zahlenwert erzeugen einen Vorschlag für die gewählte Stelle und Version.

Bei Tabellen aus dem Chat zählt ein ergänzendes Kennzahlenblatt mit dem von Chatbob erzeugten Format nicht als zweite Datentabelle. Geprüft wurde die Folge „Datei erstellen“, „Papier von 12 auf 18 ändern“, „Hefte und Stifte ergänzen“. Bei mehreren gleichberechtigten Tabellen rät Chatbob nicht, wo neue Zeilen angefügt werden sollen.

## Tabellen und Dateidaten im Chat

Bei einer erzeugten Excel-Tabelle mit eindeutiger Struktur funktioniert auch die Aufforderung „Ergänze zwei weitere Zeilen“. Für einfache unterhalb der Tabelle platzierte Balken- oder Säulendiagramme erweitert Chatbob die Datenreihen und Kategorien, verschiebt das Diagramm und prüft das Ergebnis nach dem Speichern. Bei mehreren möglichen Zielbereichen oder einem Diagramm, das bewusst nur einen Teil der Tabelle darstellt, unterbleibt die automatische Erweiterung. Das Original bleibt erhalten. Der Modelltest für „Papier von 12 auf 18 ändern, dann Hefte und Stifte anfügen“ wurde mit und ohne Diagramm ausgeführt.

Eine einzelne eindeutige Frage, etwa „Wie hoch ist die Summe aller Werte in Spalte B?“, kann der Server direkt aus der geöffneten Version beantworten. Die örtliche Berechnung ist auf 50.000 Zellen begrenzt und unterstützt Summe, Durchschnitt, Median, kleinsten und größten Wert. Eine erkannte letzte Summenzeile zählt bei der ganzen Spalte nicht mit. Bei einer ausdrücklichen Bereichsangabe zählt der benannte Bereich. Gemischte Einheiten, unbekannte Formeln, mehrdeutige Überschriften oder mehrere passende Blätter erzeugen keine bestätigte Gesamtzahl. Ein gerundeter Durchschnitt ist gekennzeichnet. Die Quellenkarte nennt Anzahl, Ergebnis, Version und Bereich. Ein Klick öffnet die zugehörigen Zellen.

Der Test mit 1.200 Werten in „Projekt A!B2:B1201“ ergab 23.860,20 €. Das freigegebene Sprachmodell erhielt zum aktuellen Rechenschritt das Ergebnis, den Bereich und die erste und letzte numerische Zelle. Der Prüfwert in einer benachbarten Textspalte blieb außerhalb der Anfrage. Die Nutzerfrage und der freigegebene Chatverlauf können weiterhin zum Kontext gehören.

Für Erzeugung und Änderungen sieht der Chat nach Abschluss einen kurzen Status. Die validierte Datei und der Entscheidungsvorschlag bleiben getrennte, zugriffsgeschützte Objekte. Auch bei älteren Nachrichten werden die internen Erzeugungsdaten beim Lesen, Kopieren, Exportieren und beim Aufbau des nächsten Modellkontexts herausgefiltert.

Die Prüfungen stehen in `tests/test_table_math.py`, `tests/test_excel_followup.py`, `tests/test_provenance.py`, `tests/test_document_checks_ui.spec.ts` und in den optionalen Modelltests `test_live_whole_table_result` und `test_live_generated_workbook_sequence`.
