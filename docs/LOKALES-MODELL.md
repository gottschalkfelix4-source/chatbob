# Die Vorschau mit lokalem Textmodell starten

Wenn du noch keinen eigenen Modellserver betreibst, kannst du in der Windows-Vorschau ein kleines Modell auf der CPU verwenden. Die Auswahl ist freiwillig. Andere interne oder externe [Verbindungen](START.md#erster-start-und-anbieter) bleiben unabhängig davon nutzbar.

## Einrichten

1. Starte Docker Desktop mit Linux-Containern. Die Prüfung lief auf Windows mit x86-64. Plane Platz für das Ollama-Image und rund 2,5 GB Modellgewichte ein. Der zusätzliche Dienst darf bis zu vier CPU-Kerne und 7 GiB Arbeitsspeicher nutzen. Webanwendung, Office und Sprache benötigen weitere Ressourcen.
2. Speichere offene Entwürfe. Der Wechsel der Startvariante kann die Webanwendung kurz neu starten. Öffne PowerShell im Projektordner und führe den ersten Befehl aus. Den zweiten benötigst du nur für die Ersteinrichtung.

```powershell
.\Vorschau-Chatbob.ps1 -MitTextmodell
.\Vorschau-Chatbob.ps1 -Aktion Code
```

3. Öffne [die Vorschau](http://localhost:8188/vorschau/) und richte beim ersten Besuch mit dem Code dein eigenes Administratorkonto ein. Die vorhandene Installation auf Port 8177 und die Vorschau haben getrennte Konten und Speicherorte.
4. Öffne **Verwaltung → Verbindungen → Lokales Textmodell**. Prüfe `http://text:11434/v1`. Die Adresse gilt im Compose-Netzwerk. Sie ist kein Link für den Browser. Aktiviere bei Bedarf **Interne Ziele für Administratoren zulassen**. Damit erlaubt die Instanz Administratoren auch künftig, interne Ziele einzurichten. Gib anschließend dieses Ziel und seine aufgelösten Adressen frei.
5. Mit **Speichern und prüfen** ruft Chatbob die Modellliste ab. Dabei wird noch keine Chatnachricht gesendet. **Qwen3 4B lokal** erscheint im Modellwähler. Das Profil ist an die Verbindung und die genaue Modellkennung gebunden. Die Vorlage beschränkt den Zugriff zunächst auf das einrichtende Konto. Über **Erweitert** kannst du weitere Personen oder Gruppen zulassen. Überprüfe auch deren Modell- und Office-Rechte.
6. Lade [Kosten.xlsx](../tests/fixtures/Kosten.xlsx) in einem neuen Chat hoch, öffne sie und wähle C3 auf dem Blatt Planung. Klicke **Mit KI bearbeiten**. Probiere „Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.“ Prüfe 150 → 165 und die neue Summe von 3.360 €. Erst **Annehmen** und **Version speichern** machen daraus v2.
7. Markiere C3 erneut und wähle **Im Chat fragen**. Frage „Warum sind das 60 Euro mehr?“ Prüfe unter **Lokal nachgerechnet** die Datei, die Versionen und die Rechnung. Das Modell formuliert frei und kann sich irren. Die Rechnung ergibt sich unabhängig davon aus vier Stück zu je 15 € mehr.
8. Klicke in **Planung** auf B3, ändere die Menge in der Formelzeile auf 5 und bestätige mit Enter. Speichere die Version und kontrolliere 3.525 € in D5. Wähle D5 und **Im Chat fragen**. Frage nach der Gesamtsumme und dem aktuellen Speicherposten. Der Posten beträgt jetzt 5 × 165 € = 825 €. Lade die Datei über **Herunterladen → Kosten.xlsx** herunter.
9. Lass die Datei geöffnet und den Bezug **Aktueller Stand** in der Eingabe stehen. Tippe „Erinnere mich am nächsten Werktag um 9 Uhr an die Kostenkontrolle.“ Überprüfe Bezugsdatei, Zeitzone und Termin. [Beispiel für die Vorschau](screens/selection/model-deadline-1440.png). Erst **Zeitplan speichern** richtet den Termin ein.
10. Wechsle zurück zu **Chat** und öffne am Dokument **Teilen**. Wähle eine Person und **Ansehen**. Kontrolliere die Vorschau und bestätige. Das andere Konto kann die Tabelle [jetzt ansehen](screens/selection/model-peer-view.png). Für die [Verwendung im Chat](screens/selection/view-only-picker-360.png) und den Download wären eigene Berechtigungen nötig. **Teilen → Widerrufen** sperrt den Zugriff bei der nächsten Berechtigungsprüfung.

[Einrichtung auf dem Desktop](screens/selection/model-1440.png) · [Einrichtung bei 360 Pixeln](screens/selection/model-360.png) · [Tatsächliche Antwort zur Preisdifferenz](screens/selection/reference-60.png)

Für Sprachaufträge richte zusätzlich **Lokale Sprache** oder [**Lokale Sprache mit Whisper**](VOICE.md#whisper-als-zweite-lokale-erkennung) ein und aktiviere **Einstellungen → Sprache → Sprachtext vor dem Senden prüfen**. Kontrolliere Zahlen, Namen und Adressen. Auf **Text bestätigen** folgt bei Änderungen eine getrennte Freigabe der Datei. [Sprachdienste und Test](VOICE.md#sprachdienste-verbinden-und-prüfen)

Für den überprüften Ablauf mit Qwen und Whisper kannst du direkt `.\Vorschau-Chatbob.ps1 -MitTextmodell -MitWhisper` starten. Wähle **Deutsch** als Erkennungssprache. Bei längeren Pausen zwischen zwei Sätzen half im Test eine Einstellung von **1.200 ms**. Der [erste Auftrag](screens/selection/whisper-first.png) und die [Rückfrage](screens/selection/whisper-second.png) blieben bis zur Bestätigung überprüfbar. Die [Antwort mit Rechnung](screens/selection/whisper-reply.png) und der [Terminvorschlag](screens/selection/whisper-task.png) stammen aus derselben Sitzung.

## Betrieb und Datenfluss

| Schritt | Verhalten |
|---|---|
| Vorbereitung | Nur beim ausdrücklichen Start mit `-MitTextmodell` steht der Download zur Verfügung. Beim ersten Aufbau werden das festgelegte Ollama-Image und [Qwen3 4B Instruct 2507 Q4_K_M](https://ollama.com/library/qwen3:4b-instruct-2507-q4_K_M) geladen. Der Downloadcontainer hat keine Chatbob-Daten, Anwendungszugänge oder freigegebenen Ports. Er wird nach Abschluss entfernt. |
| Prüfung | Das [Startskript für den Dienst](../deploy/model/start.sh) prüft das Manifest und alle Bestandteile anhand fester SHA-256-Werte. Bei einer Abweichung startet das Modell nicht. Vorhandene Gewichte bleiben im eigenen Volume `chatbob-vorschau_local-text`. Der normale Start enthält keinen neuen Modelldownload. |
| Antworten | Die [Compose-Erweiterung](../deploy/model/compose.yaml) verbindet den Textdienst nur mit dem internen Netz `inference`. Die Webanwendung schickt den erlaubten Kontext einschließlich Nachrichten und Dateiauszügen über Chat Completions dorthin. Der Dienst liest die Modellgewichte schreibgeschützt als UID 10001, hat keinen veröffentlichten Port und kann keine Cloudmodelle verwenden. Der Chatbob-Server kann andere, ausdrücklich eingerichtete Anbieter erreichen. |
| Kapazität | Im Test meldete Ollama 0.40.18 für das geladene Modell 3,9 GB und CPU-Betrieb. Der Dienst verarbeitet eine Anfrage zur Zeit. Das Profil verwendet 8.192 Kontexttokens, bis zu 1.024 Ausgabetokens, 600 Sekunden Gesamtzeit und 180 Sekunden ohne neue Daten. Die Grenzwerte sind keine zugesagte Antwortzeit. |
| Sicherung | Chats, Zugangseinstellungen und Dokumente liegen im Datenvolume der Anwendung. Die austauschbaren Modellgewichte gehören nicht zur Chatbob-Sicherung. Die Wiederherstellung und Rechteprüfung beschreibt [Betrieb](OPERATIONS.md). |

Der Dienst ist auf `qwen3:4b-instruct-2507-q4_K_M` mit der Kennung `0edcdef34593` begrenzt. Das vollständige Image und die Prüfsummen sind in den beiden verlinkten Dateien festgelegt. Die Vorlage übernimmt genau dieses Modell auch dann, wenn Ollama in `/v1/models` keinen Typ meldet. Bei widersprüchlichen Typangaben oder einem fremden Modell erfolgt keine automatische Übernahme über diese Vorlage.

## Anhalten und wieder starten

```powershell
.\Vorschau-Chatbob.ps1 -Aktion Status
.\Vorschau-Chatbob.ps1 -Aktion Stopp
.\Vorschau-Chatbob.ps1 -MitTextmodell
```

Für einen Start ohne den zusätzlichen CPU-Dienst nach **Stopp** nur `.\Vorschau-Chatbob.ps1` aufrufen. Ein bereits laufender Textdienst bleibt bei einem erneuten Start ohne Stopp erhalten. Die Modellverbindung und die eigenen Dateien bleiben beim Stoppen gespeichert. Ist der Dienst abgeschaltet, wähle ein anderes Modell oder deaktiviere die Verbindung in der Verwaltung. Ein normaler Chat mit einem anderen Dienst und [manuelle Office-Bearbeitung](START.md#excel-ohne-modell-ausprobieren) sind unabhängig davon möglich.

Fehlt die Schaltfläche, prüfe, ob die Vorschau mit der Option gestartet wurde oder das Ziel schon unter **Verbindungen** steht. Die Schaltfläche ist nur für Administratoren vorgesehen. Ein Fehler im Modellkatalog erfordert die Kontrolle des Dienststatus und der Zieladresse. Wenn eine Ausgabe unter Last abbricht, kontrolliere in der Vorschau die aktuelle Version und den Entwurf vor einer neuen Anfrage. Überschreitet die Antwort das Kontextfenster, reduziere die Dateiauswahl oder den Chatverlauf.

## Lokale Modellprüfung mit 13 Fällen

Für die [Chat- und Office-Prüfung](../tests/test_live.py) brauchst du eine Entwicklungsumgebung mit `uv sync --frozen` und einen getrennten Ollama-Testdienst mit dem oben genannten Modell unter `http://127.0.0.1:11434/v1`. Die Adresse bezieht sich auf den Rechner oder Netzwerk-Namensraum des Testprozesses. Der Textdienst der normalen Vorschau hat keinen veröffentlichten Port. Lass dessen Netzwerk unverändert.

In einer neuen PowerShell im Projektordner kannst du die Prüfung so starten.

```powershell
try {
    $env:CHATBOB_LOCAL_TEXT_TEST = '1'
    uv run --frozen pytest -q -rs tests/test_live.py
} finally {
    Remove-Item Env:\CHATBOB_LOCAL_TEXT_TEST -ErrorAction SilentlyContinue
}
```

Die Fälle laufen nacheinander mit temporären Konten, synthetischen Testdateien, 8.192 Kontexttokens, maximal 1.024 Ausgabetokens und Temperatur 0. Das Testprofil nutzt Textausgabe und fordert für Änderungsvorschläge den [JSON-Modus von Ollama](https://docs.ollama.com/api/openai-compatibility) mit `response_format` und `type=json_object` an. Die Einstellung gilt nur für den Test. Die lokale Prüfung verwendet einen Testwert als Schlüssel. Sie ignoriert externe Anbietereinstellungen und überspringt die zwei externen Sprach- und Dienstetests. Ohne die lokale Option und ohne `CHATBOB_TEST_KEY` bleiben alle 15 Tests deaktiviert.

Beim lokalen CPU-Lauf vom 30. Dezember 2026 bestanden alle 13 Fälle mit `qwen3:4b-instruct-2507-q4_K_M` in 7 Minuten und 15 Sekunden. Die Modellantwort zur Tabelle mit 1.200 Zeilen stimmte mit der berechneten Summe und zwei Stichproben überein. In der neu erzeugten Arbeitsmappe stieg die geprüfte Summe nach dem Hinzufügen von Kabel und Maus von 3.300 auf 3.436 Euro. Frühere Versuche mit anderen Einstellungen ergaben unter anderem ungültige Änderungsvorschläge. Die Laufzeit und das Ergebnis gelten für den beschriebenen Testaufbau.

Prüfe bei einer Abweichung die genaue Ausgabe. Ein abgelehnter Vorschlag mit ungültigem JSON, eine falsche Zahl oder ein zweiter Satz trotz Ein-Satz-Auftrag zählen als Fehler. Diese Prüfung misst auch die Modellqualität. Die Anwendung verlangt vor dem Speichern weiterhin eine Bestätigung.

## Wiederholbare Browserprobe mit Testdaten

Der [Browsertest](../tests/preview_model.mjs) benötigt die Entwicklungsabhängigkeiten einschließlich uv und der mit `uv sync --frozen` eingerichteten Python-Umgebung. Er setzt eine **eigene leere Testinstanz** auf Port 18190 voraus. Er erzeugt ein temporäres Administratorkonto mit Zufallspasswort, gibt nur das interne Testziel frei und arbeitet mit Kosten.xlsx. Die folgenden Befehle verwenden ein eigenes zufälliges Compose-Projekt. Sie können das Ollama-Image, die Modellgewichte und bei Sprache weitere Komponenten laden. Die Vorbereitung für den Browser steht in [Browserprüfungen](BROWSER-REGRESSION.md). Der Einrichtungscode wird per Pipe übergeben. Weder Vorschau noch laufende Installation sind ein geeignetes Testziel.

```powershell
# In einer neuen PowerShell ohne CHATBOB_ oder COMPOSE_ Variablen ausführen.
. .\deploy\LocalDocker.ps1
$name = 'chatbob-labor-' + [guid]::NewGuid().ToString('N')
$env:CHATBOB_PORT = '18190'
$env:CHATBOB_ORIGIN = 'http://localhost:18190'
$lab = @('-p', $name, '--env-file', 'deploy/preview.env', '-f', 'compose.yaml',
    '-f', 'deploy/voice/compose.yaml', '-f', 'deploy/preview.yaml',
    '-f', 'deploy/model/compose.yaml', '--profile', 'text')
try {
    docker compose @lab --profile download run --rm --no-deps -T -e FETCH_QWEN=1 text-download
    if ($LASTEXITCODE) { throw 'Modellprüfung fehlgeschlagen' }
    docker compose @lab up --wait --wait-timeout 180 --build -d
    if ($LASTEXITCODE) { throw 'Prüfserver nicht bereit' }
    docker compose @lab exec -T app python -m server.maintenance setup-code | node --no-maglev tests/preview_model.mjs
    if ($LASTEXITCODE) { throw 'Browserprobe fehlgeschlagen' }
} finally {
    docker compose @lab --profile download down --volumes
    Remove-Item Env:\CHATBOB_PORT, Env:\CHATBOB_ORIGIN
}
```

Für den Sprachtest hänge beim Aufruf von Node `--speech` hinter `tests/preview_model.mjs` an. Führe für jede Variante den ganzen Block mit einem neuen Projektnamen aus. Der Sprachtest nutzt einen virtuellen Eingang und ersetzt abweichende Wörter vor der Bestätigung. Er protokolliert die tatsächliche Erkennung unter `samples`. Beide Varianten öffnen den Download getrennt mit openpyxl und prüfen den nächsten Werktag mit v3 in der Vorschau. Ohne die Option `--pair` bleibt die Aufgabe ungespeichert.

Für die Variante mit Whisper ergänze nach der Definition von `$lab` und vor `try` die Zeile `$lab += @('-f', 'deploy/voice/whisper.yaml')`. Verwende dann im selben Block anstelle des Node-Aufrufs die folgende Zeile. Dafür sind unter Windows zusätzlich PowerShell 7 (Pfad zu `pwsh.exe`) und die deutsche Stimme **Microsoft Hedda Desktop** erforderlich.

```powershell
docker compose @lab exec -T app python -m server.maintenance setup-code | node --no-maglev tests/preview_model.mjs --whisper --windows-speech
```

Mit `--windows-speech` erzeugt der [Testhelfer](../tests/voice/windows_sample.ps1) beide Fragen direkt im Arbeitsspeicher. Fehlende Schlüsselwörter oder Beträge brechen den Test vor der Bestätigung ab. In dieser Variante wird der erkannte Wortlaut nie korrigiert. Für Vosk lasse `--whisper` und die Compose-Erweiterung weg. Optional wählt `TEST_WINDOWS_SPEAKER` eine andere installierte deutsche Teststimme.

Hänge `--full` an den Node-Aufruf an, um den [erweiterten Ablauf](WORKDAY.md#rückfrage-nach-dem-manuellen-speichern) zu prüfen. Die Probe verwirft den ersten Entwurf, wiederholt den Auftrag, nimmt den zweiten Vorschlag an und öffnet die heruntergeladene v2 unter demselben Namen als eigene Datei. Sie prüft danach die Modellantwort zu v3. Auch hier bleiben die Originaldatei und die Erinnerungsvorschau unverändert. Im Sprachlauf wird der Preisauftrag zweimal gesprochen, die Frage zu v2 einmal. Die letzte Frage zu v3 wird nach dem Auflegen getippt.

Für die genaue Frage „Warum sind das 60 Euro mehr?“ verwende `--reference` anstelle von `--full`. Diese Prüfung benötigt ein lokales Office-Image. LibreOffice öffnet die beiden Browserdownloads in jeweils einem eigenen Container ohne Netz und ohne eingebundene Verzeichnisse. Auf der ersten und letzten Seite der PDF-Ausgabe muss dieselbe erwartete Summe stehen. Die zweite Fassung wird danach unverändert wieder hochgeladen.

`--pair` öffnet außerdem eine zweite, getrennt angemeldete Browsersitzung. Diese Variante speichert eine einmalige interne Erinnerung **in der Testinstanz**. Sie prüft die Dateirechte vor einer Freigabe, beim Lesen und nach dem Widerruf. Das zweite Konto hat eine eigene Datei und keinen Zugang zum Textmodell. Für beide Varianten zusammen unter Windows führe den Build einmal vor dem obigen Testblock aus und ersetze darin die Zeile mit dem Node-Aufruf. Verwende für Whisper auch die oben genannte Ergänzung von `$lab`.

```powershell
docker build -t chatbob-office:check -f deploy/office.Dockerfile .
$env:TEST_CHATBOB_OFFICE_IMAGE = 'chatbob-office:check'
# Im try-Block nach dem Start der Dienste
docker compose @lab exec -T app python -m server.maintenance setup-code | node --no-maglev tests/preview_model.mjs --whisper --windows-speech --reference --pair
```

Der `finally`-Block entfernt nur das gerade erzeugte Testprojekt samt seinen Volumes. Die Bildschirmbilder liegen je nach Aufruf im Projekt unter `.local/model-proof`, `.local/model-speech`, `.local/model-whisper` oder dem entsprechenden Verzeichnis mit dem Zusatz `-windows`. Die [lokale Excel-Probe](WORKDAY.md#mit-einem-eigenen-lokalen-modell-prüfen) verwendet alternativ einen bereits vorhandenen Chatdienst.
