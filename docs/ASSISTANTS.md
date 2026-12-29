# Assistenten und Vorlagen

## Einen Assistenten einrichten

Unter **Entdecken → Assistenten → Assistent** trägst du Name, Kurzbeschreibung, Symbol und Anweisungen ein. Ergänze bei Bedarf Gesprächseinstiege, Stil und Ausgabeformat. Ein fest gewähltes Modellprofil gilt im Chat und beim Test. Mit **Im Chat wählen** bleibt die Modellauswahl offen.

Wissensquellen und Werkzeuge verweisen auf eine bestimmte Version. Eine neuere Version lässt sich gezielt auswählen. **Kein persönlicher Kontext** ist die Voreinstellung. Bei persönlichem Kontext gelten die Einstellungen und Rechte der Person, die das Gespräch führt. Im Projekt und beim privaten Test bleibt dieser Kontext ausgeschaltet.

1. Speichere den privaten Entwurf. Auf dem Desktop siehst du rechts daneben das Testgespräch. Auf dem Smartphone liegt es unter der Konfiguration.
2. Wähle eine Testfrage und dann **Test prüfen**. Vor dem Senden zeigt Chatbob Modell, Ziel, Eingabe, Quellen und verfügbare Kosteninformationen. Für jede Runde gelten die üblichen Rechte, Kontingente und Freigabeprüfungen.
3. Sende den Test und prüfe die Antwort. Du kannst im Testverlauf nachfragen, eine laufende Antwort stoppen oder den Test zurücksetzen. Das Testgespräch ist an die aktuelle Version, die eigenen Werkzeugzugänge und das gewählte Modellprofil gebunden. Es läuft nach einer Stunde ab. Eine neue Fassung, das Veröffentlichen und die Rücknahme entfernen den bisherigen privaten Testverlauf. Die Verbrauchsbuchung bleibt erhalten.
4. Überprüfe Texte und Einstellungen auf vertrauliche Informationen. Nach einem erfolgreichen Test kannst du die aktuelle Version **veröffentlichen**. Dafür brauchst du das Recht zum Teilen. Eine Veröffentlichung legt eine geprüfte Version an. Sie gibt noch keiner weiteren Person Zugriff.
5. Über **Teilen** wählst du ein Konto oder eine Gruppe aus. Die Berechtigung **Verwenden** erlaubt den Einsatz im Chat. Jedes Konto benötigt zusätzlich eigene Rechte an den eingesetzten Modellen, Verbindungen, Dateien und Werkzeugen. Fehlende Berechtigungen erscheinen vor der Verwendung.
6. Mit **Zurücknehmen** widerrufst du sämtliche Freigaben dieser Definition. Inhaltliche Änderungen und die Wiederherstellung älterer Versionen erzeugen wieder einen privaten Entwurf. Für eine neue Veröffentlichung ist ein neuer Test erforderlich.

[Desktop-Editor](screens/desktop/assistant.png) · [Mobiler Test](screens/mobile/assistant.png)

## Was im Test enthalten ist

Der Assistent erhält seine eigenen Anweisungen, Stil- und Formatvorgaben, die freigegebenen Referenzen, die bisherige Unterhaltung dieses Tests und deine aktuelle Frage. Deine persönlichen Profilanweisungen, Erinnerungen, Antwortsprache, Maßeinheiten und Modellparameter bleiben außen vor. Modell- und Gruppenvorgaben, Kontingente und externe Versandfreigaben gelten weiter.

Ein Test liefert eine Textantwort. Auch bei einer Frage nach einer Präsentation entstehen keine neuen Dateien. Websuche, externe Werkzeugaktionen, Projektdaten aus dem aktiven Chat und andere Gesprächsverläufe sind ausgeschlossen. Als Referenz ausdrücklich hinterlegte und berechtigte Dateien bleiben Teil der Anfrage. Testnachrichten erscheinen weder in der normalen Chatliste noch im persönlichen Export.

Fehlende Abhängigkeiten meldet die Oberfläche nach Typ und Position. Falls mehrere Dateien oder Werkzeuge fehlen, werden sie gemeinsam aufgelistet. Die Namen gesperrter Quellen bleiben verborgen. Ein Wechsel des Testmodells oder der persönlichen Werkzeuganmeldung erfordert einen neuen Test. Ein inzwischen veränderter Testverlauf kann aus einem älteren Browserfenster nicht versehentlich bestätigt oder zurückgesetzt werden.

Chat und Sprachchat übergeben den gewählten Versionsstand und gegebenenfalls den Galerieeintrag. Der Server prüft beim Einsatz auch während der Modellantwort, ob die Werkzeugrechte, persönlichen Anmeldungen und der aktive Galerieeintrag noch gelten. Bereits zum Anbieter übermittelte Inhalte lassen sich bei einem Entzug nicht zurückholen.

## Sicherheit und Grenzen

Nur die Eigentümerin oder der Eigentümer verwaltet die Definition, frühere Versionen und das Testgespräch. Die Versionsübersicht und **Wiederherstellen** nutzen dieselbe Historie wie der übrige Arbeitsbereich. Eine Kopie erhält eine neue Identität und übernimmt keine Freigaben oder Testnachrichten.

Freigegebene Definitionen enthalten keine Verbindungsgeheimnisse und keine Testverweise. Bei persönlichen Werkzeugzugängen muss jedes Konto die eigene Anmeldung verbinden. Die Prüfung bekannter Schlüsselmuster ist eine zusätzliche Vorsichtsmaßnahme. Entferne vertrauliche Informationen auch aus Freitext, Dateinamen und Anweisungen. Eine persönliche Modellverbindung lässt sich privat testen. Für die Veröffentlichung muss ein gemeinsam verwalteter Zugang gewählt werden.

Die Werkzeugliste beschreibt freigegebene Fähigkeiten und prüft Version, Rechte und Dienstzugang. Werkzeuge startest du ausdrücklich im Bereich **Werkzeuge**. Ein Test führt keine automatische Aktion aus. Das interne Verzeichnis umfasst Assistenten und Vorlagen. Beliebige Programmpakete lassen sich dort nicht hochladen.

## Vorlagen verwenden

Unter **Entdecken → Vorlagen** erstellst du wiederverwendbare Texte. Referenzdateien können fest hinterlegt oder über ein Eingabefeld ausgewählt werden. Im Chat führt **/** ebenfalls zur Bibliothek.

| Platzhalter | Eingabe |
| --- | --- |
| `{{Thema}}` | Kurzer Text |
| `{{Notizen:multiline}}` | Mehrzeiliger Text |
| `{{Betrag:number}}` | Zahl mit möglichen Nachkommastellen |
| `{{Datum:date}}` | Datum |
| `{{Zeitraum:period}}` | Beginn und Ende in chronologischer Reihenfolge |
| `{{Quelle:file}}` | Berechtigte Datei mit Versionsbezug |
| `{{Schwerpunkt:choice|Zeit|Kosten}}` | Auswahl aus vorgegebenen Werten |

Ein Platzhalter darf sich wiederholen. Sein Wert wird einmal erfasst und unverändert eingesetzt. Der Lernmodus ergänzt Rückfragen, abgestufte Hilfen und eine Übung. Für Schreibaufträge lassen sich Ton, Zielgruppe, Länge und Korrekturen vorgeben. Die Vorschau zeigt den resultierenden Nachrichtentext.

**Einsetzen** ersetzt den Eingabetext im Chat und hängt die geprüften Dateiversionen an. Du kannst die Nachricht vor dem Senden bearbeiten. Mit Aufgabenrecht lässt sich aus einem normalen privaten Chat eine Vorlage mit höchstens einer Quelle als Aufgabe vorbereiten. Zeitplan und Bestätigung folgen im Aufgabendialog.

[Vorlage mit Zeitraum und Quelldatei](screens/desktop/template.png)

## Eine vorhandene Datei wiederverwenden

Unter **Entdecken → Vorlagen → Aus Datei** eine gespeicherte DOCX- oder PPTX-Datei auswählen. **Vorlage vorbereiten** öffnet einen Entwurf. Beim Speichern wird die ausgewählte Dateiversion festgehalten. Für eine neue Grundlage im Editor die passende Version auswählen und die Vorlage erneut speichern.

### Einen Bericht für einen anderen Zeitraum schreiben

Mit **Mit KI neu erstellen** wird die Referenz als Gliederung für den neuen Bericht oder Foliensatz verwendet. Die Vorlage enthält die Felder **Datenquelle** und **Zeitraum**. Bei jeder Verwendung zum Beispiel die freigegebene Auftragsliste und den Zeitraum Januar bis März auswählen. Der Vorschautext und die beiden Dateiversionen werden nach **Einsetzen** im Chat sichtbar. Erst das Senden setzt die Generierung in Gang. Das Modell verarbeitet Textauszüge. Das neue Dokument erhält eine eigene Gestaltung. Datenabdeckung, Berechnungen und Aussagen müssen geprüft werden.

### Markierte Felder ohne KI in eine Kopie einsetzen

Für **Felder lokal ausfüllen** enthält die ursprüngliche Datei beschriftete Platzhalter. Ein Titel kann etwa `Quartalsbericht {{Thema}}` lauten, ein Absatz darunter `Zeitraum {{Zeitraum:period}}`. Die Schreibweise aus der Tabelle gilt auch für Zahlen, Datum und Auswahllisten mit zwei bis 16 Optionen. Wiederholungen mit identischer Schreibweise übernehmen denselben Wert.

1. **Felder lokal ausfüllen** auswählen und die erkannten Felder prüfen. Die Verarbeitung erfolgt auf dem eigenen Chatbob-Server.
2. Vorlage speichern, öffnen, Werte eingeben und der Kopie einen neuen Namen geben.
3. **Kopie prüfen** zeigt die Änderungen in Absätzen, Tabellenzellen oder Folientexten sowie den Speicherort. Formathinweise gesondert beachten. **Kopie speichern** legt eine neue Datei an und öffnet sie im Editor. Die Originaldatei bleibt unverändert.

Die Kopie landet bei einer privaten Quelle in der eigenen Bibliothek oder bei einer Projektquelle im selben Projekt. Projektmitglieder mit Leserecht können die ausgefüllten Werte sehen. Eine lokale Einschränkung bleibt erhalten. Erforderlich sind die Rechte für Chat, Office, Upload und Export sowie Verwenden, Bearbeiten und Herunterladen für die Datei und gegebenenfalls Bearbeiten für das Zielprojekt. Eine bloße Vorlagenfreigabe gewährt diese Rechte nicht.

Die Bestätigung gilt fünf Minuten und ist an Sitzung, Vorlagenstand, Dateiversion, Ziel, Projektfreigaben und Vorschau gebunden. Der Server erzeugt die Änderungen nur aus den erkannten Feldern. Bei einem neuen Quellstand oder veränderten Rechten das Formular erneut öffnen. Die Kopie wird nur gespeichert, wenn der Inhalt der geänderten XML-Teile einschließlich ihrer Formatierung mit den erwarteten Textersetzungen übereinstimmt. Geprüft werden auch die ursprünglichen Binärteile. Text kann bei veränderter Länge dennoch umbrechen oder überlaufen. Vor der Weitergabe das Layout kontrollieren.

Unterstützt werden zusammenhängend formatierte Felder in Word-Absätzen und Word-Tabellenzellen sowie in Folientextfeldern. Geteilte Platzhalter, verschachtelte Felder, Notizen, Kopf- oder Fußzeilen, PowerPoint-Tabellen, Verknüpfungen und eingebettete Objekte sind keine unterstützten Einsatzorte. Mehrzeilige Eingaben und Datenquellenfelder gehören zum Modellweg. Die direkte Kopie unterstützt bis zu 50 unterschiedliche Felder und 100 Vorkommen mit jeweils bis zu 600 Zeichen Eingabetext, abhängig vom Typ. Bei unklarer Zuordnung oder Formatänderungen wird der Vorgang abgebrochen.

## Reproduzierbare Tests

```powershell
$env:UV_OFFLINE = "1"
.venv\Scripts\python.exe -X utf8 -m pytest -q tests/test_assistants.py tests/test_assistant_templates.py tests/test_assistant_isolation.py tests/test_extension_directory.py tests/test_chat.py tests/test_boundaries.py tests/test_output_formats.py tests/test_realtime.py
node node_modules/vitest/vitest.mjs run web/templateFields.test.ts
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vite/bin/vite.js build --outDir .local/assistant-tests/dist
node node_modules/@playwright/test/cli.js test -c tests/assistants/playwright.config.ts
```

Im gezielten Lauf bestanden 94 Python-Prüfungen, drei Feldtests und acht Chromium-Szenarien. Die Prüfungen verwenden synthetische Konten, eine temporäre Datenbank und lokale Protokolldoubles. Sie umfassen getrennte Testverläufe, fehlende Modell-, Datei- und Werkzeugrechte, persönliche Werkzeugzugänge, Gruppenfreigabe, veränderte Projektmitgliedschaft, Rücknahme während einer Antwort und Versionswiederherstellung. Word- und PowerPoint-Dateien wurden mit eigenen Parsern wieder geöffnet und auf Text und Formatierung geprüft. Absichtlich veränderte Formatierung und nicht unterstützte Platzhalter führten zum Abbruch.

Die Browserläufe prüfen Anmeldung, Veröffentlichung und Test auf Desktop und Smartphone sowie beide Vorlagenwege bei 360 und 1.440 Pixeln Breite. Der Modellweg verwendet eine fest vorgegebene synthetische Antwort. Die Prüfungen belegen weder das Layout in Microsoft Office noch die Qualität eines externen Modells.
