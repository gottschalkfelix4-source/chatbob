# Browserprüfungen in Chatbob

## Arbeitsstand vom 30. Dezember 2026

Die [Zusammenfassung nach Konfiguration](acceptance-1230/browser.json) zählt pro Test genau einen erfolgreichen Durchlauf. In 43 Konfigurationen bestanden 444 Fälle, ohne übersprungene Tests. Einzelne Prüfungen liefen mit Chromium, Firefox und WebKit, andere mit dem Browser der jeweiligen Konfiguration. Der Test in Windows-WebKit liefert keine Aussage zu Safari auf einem iPhone. Im Testbrowser fehlte der Mikrofonzugriff.

Sieben Konfigurationen tragen die Kennzeichnung `repeat`. Bei der Wiederholung standen zuvor belegte lokale Testports wieder zur Verfügung. Außerdem gab es unter Windows einzelne Prozessabbrüche mit dem Rückgabewert 3221226505. Der Code allein belegt keine Ursache. Für den separaten Lauf von [tests/preview_model.mjs](../tests/preview_model.mjs) funktionierte Node 24.15.0 mit `--no-maglev` für Tastatur und Sprache. Für die zusätzliche Sprachprobe mit [Whisper und Vosk](VOICE-CHECKS.md#vergleich-der-lokalen-erkennung) kamen die synthetischen Aufnahmen über einen virtuellen Eingang in Chromium. Die [Teststrecke für einen Arbeitstag](WORKDAY.md) bestand einschließlich des Wechsels von der Sprachsteuerung zur getippten Erinnerung in Chromium und Firefox.

Die jüngsten Änderungen führten zu weiteren gezielten Läufen. Die [Sprachprüfung](../tests/voice/transcript.spec.ts) fing einen Auftrag für „alle Preise“ bei markierter Einzelzelle ab. Die [Websuche](../tests/websearch/flows.spec.ts) unterschied eine Frage zur aktuellen Datei von einer ausdrücklich gewünschten Internetsuche. Ein Lauf der integrierten Sprachprüfung scheiterte am Namen des lokalen Testimages für OCR. Mit demselben Image unter dem zugelassenen Namen `chatbob-office:test-1230-latest-final` bestanden alle sieben Fälle. Die Matrix zählt jeden Fall einmal.

Die [Live-Office-Prüfung](../tests/liveoffice/flows.spec.ts) wurde zusätzlich komplett in allen drei Browsern wiederholt. Im ersten Versuch störten sich zwei Tests mit demselben Dateinamen. Browser, Wiederholungsnummer und Versuch unterscheiden nun die Testdateien. Im gemeinsamen Lauf bestanden danach alle 132 Fälle. Die 44 Fälle der Matrix sind darin enthalten. Die [Tests zu Dokumententwürfen](DOCUMENT-CHECKS.md#entwurf-beim-tippen-und-verbindungsausfälle) prüften auch einen verlorenen Serverbescheid und das Weiterschreiben während der automatischen Sicherung.

Die Testserver für [Bedienung](../tests/accessibility/site.mjs) und [Sprachmessung](../tests/voice/checks_ui.mjs) verwenden den [gebauten Webclient](../tests/serve_ui.mjs) über Vite Preview. Die Tests für den Fokus der Quellenangaben und die Rückkehr aus dem Tabellenexport prüfen die Bedienung direkt über die Tastatur. Die Sprachmessung verwendet virtuelle Tonquellen. Die Geräteabnahme bleibt offen.

Die nachfolgenden Befehle nennen die Voraussetzungen und die ausführbaren Gruppen. Weitere Ergebnisse für frühere Versionen sind historische Prüfungen.

## Gemeinsamer Teststarter

Die [Browsermatrix](../tests/browser_matrix.py) startet 43 Konfigurationen einzeln oder in Gruppen. Einige benutzen denselben Port oder dieselben Verzeichnisse. Gruppen deshalb auf derselben Maschine nacheinander ausführen. Im Testverzeichnis entstehen neue Screenshots. Die Tests benutzen keine Zugangsdaten der installierten Anwendung. Die Sprachtests verwenden synthetische Eingänge.

Vorausgesetzt sind Node.js 24, Python 3.12, uv und für die vollständige Prüfung Docker mit Linux-Containern, FFmpeg und die im Projekt beschriebenen Test-Images für [Office](DOCUMENT-CHECKS.md) und [Sprache](VOICE.md). Die ersten fünf Befehle zum Installieren der Pakete, Browser und Images sind nur bei Bedarf auszuführen. Die Tests verwenden die lokal vorhandenen Werkzeuge.

```sh
uv sync --frozen
npm ci
npx playwright install chromium firefox webkit
docker build -t chatbob-office:check -f deploy/office.Dockerfile .
export TEST_CHATBOB_OFFICE_IMAGE=chatbob-office:check
docker build -t chatbob-voice:check deploy/voice
uv run --frozen python -m tests.browser_matrix core
uv run --frozen python -m tests.browser_matrix services
uv run --frozen python -m tests.browser_matrix devices
uv run --frozen python -m tests.browser_matrix load
```

Alternativ startet `uv run --frozen python -m tests.browser_matrix all` alle Gruppen. Der Starter prüft TypeScript, erzeugt die benötigten statischen Builds und schreibt je Konfiguration ein Protokoll nach `.local/browser-matrix`. Nach einem Fehler laufen die unabhängigen Konfigurationen weiter. Am Ende meldet der Prozess den Fehler mit einem eigenen Rückgabewert. `--help` listet die einzelnen Namen. Für den Bereich Eingabe und Antwort genügen `motion output`, für Anhänge und Entwürfe `documents liveoffice panels`. Die [Sprachmessung mit 20 Wiederholungen](VOICE-CHECKS.md) und Tests mit externen Diensten sind getrennte Läufe.

In PowerShell gilt `$env:TEST_CHATBOB_OFFICE_IMAGE = "chatbob-office:check"`. Damit verwenden die Tests das separat gebaute Office-Image. Ohne diese Variable verwenden die Browserprüfungen `chatbob-office:local` und der unabhängige LibreOffice-Test `chatbob-office:dev`. Beide lassen sich so gezielt gegen denselben Stand prüfen. Die Tests für Belege und Sprachaufträge starten einzeln mit `uv run --frozen python -m tests.browser_matrix evidence voice-tasks`.

## Bedienung als Video

Das folgende Beispiel für PowerShell zeichnet eine eigene lokale Browsersitzung mit dunklem Design und synthetischen Konten auf. Es zeigt den Denkaufwand, Texteingabe, Statuswechsel, Tabellenaufbau, Upload und eine bestätigte Excel-Änderung. Die Browser-App nutzt den regulären Antwortstrom und die Office-Verarbeitung. Der Testdienst liefert planbare Antwortteile. Die Aufnahme beginnt nach der Anmeldung.

```powershell
npm run build -- --outDir .local/motion/dist
$env:CHATBOB_MOTION_TOUR = "1"
try {
  npx playwright test --config tests/motion/config.ts
} finally {
  Remove-Item Env:CHATBOB_MOTION_TOUR
}
```

Die Aufnahme liegt unter `.local/motion/chatbob.webm`. Der optionale Film und temporäre Ablaufspuren bleiben lokal.

## Einzelprüfungen für Anhänge, Recherche und Projektwissen

Für die Prüfung im Projektverzeichnis eine frische PowerShell ohne Konfiguration einer laufenden Instanz verwenden. Node-Abhängigkeiten, uv-Umgebung und Playwright-Chromium müssen bereits lokal installiert sein. Für den PDF-/ODT-Block wird zusätzlich das vorhandene Docker-Image `chatbob-office:local` benötigt. Der Test startet kurzlebige Office-Prozesse ohne Netzwerk oder eingebundene Verzeichnisse.

Jeden Block einzeln ausführen und nach dem ersten Fehler den betroffenen Lauf prüfen. Playwright startet die Testserver selbst mit synthetischen Konten und temporären Datenbanken. Kein Dienst auf den Testports darf bereits laufen. Für Recherche, Websuche, CSV und PDF wird 18183 nacheinander benutzt. Projekte und Bibliothek verwenden 18484, Medien 18737 und 18738.

```powershell
$env:UV_OFFLINE = "1"
$env:UV_FROZEN = "1"
$env:UV_NO_SYNC = "1"
$env:PLAYWRIGHT_WEBSEARCH_PORT = "18183"
$vite = "node_modules/vite/bin/vite.js"
$pw = "node_modules/@playwright/test/cli.js"

node $vite build --outDir .local/research-ui/dist
node $pw test -c tests/test_research_ui.config.ts test_research_ui.spec.ts test_tools_ui.spec.ts test_knowledge_ui.spec.ts
node $vite build --outDir .local/websearch/dist
node $pw test -c tests/websearch/playwright.config.ts
```

```powershell
node $vite build --outDir .local/library-ui/dist
node $pw test -c tests/library/config.ts
node $pw test -c tests/media/playwright.config.ts media.spec.ts media_review.spec.ts
```

Die Medienkonfiguration startet Vite selbst. Die übrigen Konfigurationen laden den jeweiligen statischen Build. Für die Dateien den ersten Build unter `.local/research-ui/dist` beibehalten. Erst nach bestandenen Browserfällen die erzeugten Downloads erneut einlesen.

```powershell
node $pw test -c tests/test_research_ui.config.ts test_csv_ui.spec.ts
node $vite build --outDir .local/csv-ui/dist
node $pw test -c tests/csv_checks/playwright.config.ts
uv run --frozen python -m tests.csv_checks.verify_output
node $vite build --outDir .local/pdf-ui/dist
node $pw test -c tests/pdf_checks/playwright.config.ts
uv run --frozen python -m tests.pdf_checks.verify_output
```

## Erwartetes Verhalten

- Beim normalen Chat-Upload bleibt die Eingabe sichtbar. Erst der Klick auf den gewünschten Anhang öffnet die Datei. Die [CSV-Prüfung](CSV.md) umfasst den zweiten Anhang und Änderungen bis Version 2. Die [PDF-Prüfung](PDF-CHECKS.md) und die [Dateiannahme](INTAKE.md) umfassen getrenntes Öffnen, Mischseiten, kurze geschützte Vorschauen und das gezielte Ersetzen eines von zwei gleichnamigen Anhängen.
- [Recherche](RESEARCH.md) und [Konnektoren](CONNECTORS.md) prüfen unter anderem Freigaben, Stopp vor dem Modellaufruf, Weiterarbeit mit Quellen, individuelle Widerrufe und getrennte Löschschritte. [Bibliothek](LIBRARY.md) und [Wissenssuche](KNOWLEDGE.md) prüfen Projektgrenzen und historische Treffer.
- Die [Medienfälle](MEDIA.md) prüfen Masken, Varianten, Abbruch, Vergleich und lokale Wiedergabe. Die verwendeten Modell-, Such- und Medienantworten sind simuliert. Die Prüfung trifft keine Aussage über öffentliche Suchindizes oder die Ausgabequalität externer Modelle.
- Bei Fehlern geben Playwright und die jeweiligen Unterordner von `.local/` Auskunft über den letzten Lauf. Eine erneute Ausführung derselben Konfiguration kann ältere Testberichte ersetzen.
