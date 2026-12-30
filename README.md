# Chatbob

Selbst gehosteter KI-Arbeitsbereich für Text, Sprache und Dokumente. Die Oberfläche läuft im Browser, die Daten liegen auf deinem Server. Du entscheidest, welche Modellanbieter und Funktionen die einzelnen Konten verwenden dürfen.

**Version 0.9.0 · Vorschau für Einzelserver** · [Unraid](docs/UNRAID.md) · [Einstieg](docs/START.md) · [Modellkatalog](docs/MODELS.md) · [Testergebnisse](docs/ABNAHME.md) · [Sicherung](docs/OPERATIONS.md) · [Sicherheitshinweise](SECURITY.md)

**Neu in 0.9.0** · Unter **Entdecken → Browser → Interaktiv** kannst du dich auf freigegebenen Seiten in einem eigenen, leeren Chromium-Profil anmelden. Du bestätigst jeden Abruf und Versand. [Bedienung und Grenzen](docs/BROWSER.md) · [Vorhandene Unraid-Installation aktualisieren](docs/UNRAID.md#update-auf-090)

Du kannst einzelne Office-Bereiche gestalten, in Excel den Rechenweg nachvollziehen und [nur bei einer Änderung der Gesamtsumme eine Meldung erhalten](docs/TASKS.md#eine-markierung-überwachen). Die Verwaltung bietet eine [Hörprobe mit lokaler Erkennung](docs/VOICE.md#sprachdienste-verbinden-und-prüfen). Die optionalen Dienste für Sprache und Textmodell lassen sich aus dem Quellstand der Version ergänzen. [Arbeitsstand](docs/PLAN.md)

Mit [Folgeaufträgen](docs/DOCUMENT-CHECKS.md#gestaltung-und-inhalt-per-folgeauftrag-ändern) kannst du Excel-, Word- und PowerPoint-Dateien weiterbearbeiten. „Ändere die Menge für Papier auf 18 und mach das Layout grün“ erzeugt einen Vorschlag, in dem du Werte und Gestaltung getrennt übernehmen kannst.

Ein Klick auf die Quellennummer führt zur [Textstelle für die jeweilige Aussage](docs/RESEARCH.md#eine-aussage-prüfen). Im [Sprachchat](docs/VOICE.md) lassen sich [Termine und Dateiprüfungen](docs/TASKS.md) vorbereiten und verschieben. Die [Anbieterverwaltung](docs/PROVIDER-CHECKS.md#grenzen-und-parameter) zeigt, woher die Grenzen eines Modells kommen und welche Werte für die nächste Antwort gelten.

**Bestehende Installation aktualisieren**

Die [integrierte Websuche](docs/RESEARCH.md) kann Suchbegriffe automatisch an öffentliche Dienste übermitteln. Die Verwaltung kann die Suche abschalten oder einen eigenen Dienst zuordnen. Das Datenbankschema bleibt gegenüber 0.2.0 unverändert. Vor dem Update Datenverzeichnis und Tresorschlüssel geschützt sichern. Bei einem Wechsel von 0.1.x auf Schema 3 können ältere Programmversionen die aktualisierte Datenbank nicht öffnen. [Änderungen](STATUS.md) · [Upgrade und Rückweg](docs/UPGRADE-CHECKS.md).

![Chatbob im dunklen Design](docs/screens/desktop/start-dark.png)

## Getrennte Vorschau unter Windows

Mit Docker Desktop im Linux-Modus startet [Vorschau-Chatbob.ps1](Vorschau-Chatbob.ps1) den aktuellen Quellstand parallel zu einer bestehenden Installation. Die Vorschau verwendet ein eigenes Datenvolume, bindet nur an die lokale Adresse und enthält Office, Code und den CPU-Sprachdienst. Der erste Build kann Modelle zur Spracherkennung herunterladen. Du kannst einen vorhandenen Modellserver verbinden oder [Qwen3 4B als lokales Textmodell](docs/LOKALES-MODELL.md) mitstarten.

```powershell
.\Vorschau-Chatbob.ps1
.\Vorschau-Chatbob.ps1 -Aktion Code
```

Für die [interaktive Anmeldung](docs/BROWSER.md#interaktiv-anmelden) startet `.\Vorschau-Chatbob.ps1 -MitBrowser` den zusätzlichen Browserdienst. Die Option lässt sich mit `-MitTextmodell` und `-MitWhisper` kombinieren. Beim ersten Start prüft der Dienst die Chromium-Sandbox.

Für die Variante mit lokalem Textmodell lautet der erste Befehl `.\Vorschau-Chatbob.ps1 -MitTextmodell`. Der erste Start lädt zusätzlich das Ollama-Image und rund 2,5 GB Modellgewichte. Richte danach in **Verwaltung → Verbindungen** zuerst **Lokales Textmodell** und bei Bedarf **Lokale Sprache** ein. Für beide Ziele brauchst du keinen API-Schlüssel.

Öffne [localhost:8188/vorschau](http://localhost:8188/vorschau/) und lege dein Administratorkonto mit dem einmaligen Code an. Folge dann dem [Einstieg](docs/START.md). Die Vorschau ignoriert die lokale `.env` und benötigt eine PowerShell ohne gesetzte `CHATBOB_`- oder `COMPOSE_`-Variablen. Sie startet nach einem Docker-Neustart nur auf Anforderung.

```powershell
.\Vorschau-Chatbob.ps1 -Aktion Status
.\Vorschau-Chatbob.ps1 -Aktion Stopp
```

Für eine lokale Unterhaltung mit Excel und Sprache starte `.\Vorschau-Chatbob.ps1 -MitTextmodell -MitWhisper`. Beim ersten Start werden das Textmodell und die zusätzliche [Whisper-Erkennung](docs/VOICE.md#whisper-als-zweite-lokale-erkennung) heruntergeladen. Die [Anleitung](docs/LOKALES-MODELL.md) zeigt, wie du die beiden Dienste mit deinem Konto verbindest. Wiederhole beim nächsten Start die gewünschten Optionen.

Für einen Neustart ohne Zusatzdienste nach **Stopp** nur `.\Vorschau-Chatbob.ps1` aufrufen. Das Volume `chatbob-vorschau_data` bleibt beim Stoppen erhalten.

**Direkt ausprobieren.** Nach der Ersteinrichtung kannst du [Kosten.xlsx](tests/fixtures/Kosten.xlsx) in der Bibliothek hochladen und öffnen. Ändere C3 auf 165 und speichere die neue Version. Der [Vergleich von D5](docs/START.md#excel-ohne-modell-ausprobieren) zeigt, warum sich die Summe von 3.300 € auf 3.360 € erhöht. Hierfür brauchst du keinen Modellzugang.

## Start mit Docker Compose

Nach dem Klonen im Projektordner ausführen. Docker mit Linux-Containern und dem Compose-Plug-in wird benötigt.

```sh
docker compose up -d --wait --build
docker compose exec app python -m server.maintenance setup-code
```

Öffne [Chatbob](http://127.0.0.1:8177/). Mit dem einmaligen Code legst du das erste Administratorkonto an. Lass die Registrierung für eine persönliche Installation geschlossen. Es sind keine Beispielkonten und keine Anbieterschlüssel im Image enthalten. Unter Windows gibt es auch `.\Start-Chatbob.ps1` und `.\Stop-Chatbob.ps1`.

Für interaktive Sitzungen zusätzlich das Profil `browser` verwenden. Mit `docker compose --profile browser up -d --wait --build` starten, anschließend in **Entdecken → Browser** einen vertrauten Host zur Anmeldung erlauben. Für den Zugriff außerhalb des lokalen Rechners ist HTTPS erforderlich.

Zum Pausieren und Weiterarbeiten genügen `docker compose stop` und `docker compose start`. Die Daten bleiben im Volume erhalten. **`docker compose down -v` löscht die Volumes.** Erstelle vor Versionswechseln ein [geprüftes Backup einschließlich separater Schlüsselsicherung](docs/OPERATIONS.md).

## Unraid

**Zum Aktualisieren** dem [Update mit Rückweg](docs/UNRAID.md#update-auf-090) folgen. Die optionale [Browser-Vorlage](deploy/unraid/chatbob-browser.xml) verwendet `ghcr.io/gottschalkfelix4-source/chatbob:browser-0.9.0` und ein eigenes [Seccomp-Profil](deploy/browser-seccomp.json).

Eine neue Installation startet über das Unraid-Terminal. Das Skript richtet zwei DockerMan-Vorlagen ein, prüft die Images und fragt nach der Bindung des Webdienstes. Prüfe [Installationsweg und Voraussetzungen](docs/UNRAID.md) und [Skript](deploy/unraid/install.sh) vor dem Ausführen.

```bash
chatbob_script=$(curl -qfsSL --proto '=https' --proto-redir '=https' https://raw.githubusercontent.com/gottschalkfelix4-source/chatbob/v0.9.0/deploy/unraid/install.sh) && bash -c "$chatbob_script"
```

Die Images für Linux amd64 heißen `ghcr.io/gottschalkfelix4-source/chatbob:0.9.0` und `ghcr.io/gottschalkfelix4-source/chatbob-office:0.9.0`. Der Installer unterstützt auch die Archive mit Prüfsummen der [Version 0.9.0](https://github.com/gottschalkfelix4-source/chatbob/releases/tag/v0.9.0).

## Möglichkeiten

| Bereich | Einstieg |
| --- | --- |
| Chat | Modell direkt am Eingabefeld wählen, Verlauf verzweigen, Antworten vergleichen und exportieren. [Bedienung und Modelle](docs/START.md) |
| Sprache | Diktat, Vorlesen und Freisprechen mit Unterbrechung. [Sprachdienste](docs/VOICE.md) und [optionale Echtzeitverbindung](docs/REALTIME.md) |
| Dateien | DOCX, XLSX und PPTX mit versionierten Entwürfen, Datenanalyse, PDF, CSV, OCR und Zeitmarken. [Formate](docs/START.md#dokumente) · [Analyse](docs/ANALYSIS.md) · [Audio und Video](docs/TIMELINE.md) |
| Projekte | [Wissenssammlungen und Quellen](docs/KNOWLEDGE.md), [Assistenten und Vorlagen](docs/ASSISTANTS.md), [Import](docs/IMPORT.md) |
| Browser | [Quellen lesen und vergleichen, getrennte Anmeldung, JavaScript und bestätigte Formularübertragung](docs/BROWSER.md) |
| Werkzeuge | [Recherche und externe Aktionen](docs/RESEARCH.md), [Medien](docs/MEDIA.md), [optionale Codeausführung](docs/CODE.md), [Aufgaben](docs/TASKS.md) |
| Administration | [Konten und Rechte](docs/ACCOUNTS.md), [OIDC](docs/SSO.md), [Betrieb und Wiederherstellung](docs/OPERATIONS.md), [Systemaufbau und API](docs/TECHNIK.md) |

## Prüfstand

Der [Abnahmebericht](docs/ABNAHME.md) zeigt je Anwendungsfall die tatsächlichen Nachweise und Grenzen. Die [Betriebstests](docs/OPERATIONS-TESTS.md) umfassen isolierte Sicherung und Wiederherstellung, TLS, Abbruch, OCR und Dienstfehler. [Screenshots](docs/BILDER.md) zeigen Desktop- und Mobilansichten mit synthetischen Daten.

```sh
uv sync --frozen
npm ci
npm test
npm run build
uv run --frozen pytest -q
npx playwright install chromium firefox webkit
npx playwright test
```

Für die [vollständige Browserprüfung](docs/BROWSER-REGRESSION.md) gibt es einen gemeinsamen Teststarter. Mit `uv run --frozen python -m tests.browser_matrix motion output` prüfst du gezielt Denkaufwand, Menüs und die schrittweise Antwortanzeige.

Für die Entwicklung verwenden wir Python 3.12, uv und Node.js 24. Die Tests erzeugen temporäre Arbeitsbereiche. Der echte Anbietertest bleibt ohne explizite Umgebungsvariable deaktiviert. Details zu Testdaten, Ports und gesonderten Prüfungen stehen im [technischen Handbuch](docs/TECHNIK.md).
