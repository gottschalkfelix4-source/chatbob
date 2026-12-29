# Chatbob

Selbst gehosteter KI-Arbeitsbereich für Text, Sprache und Dokumente. Die Oberfläche läuft im Browser, die Daten liegen auf deinem Server. Du entscheidest, welche Modellanbieter und Funktionen die einzelnen Konten verwenden dürfen.

**Version 0.7.1 · Vorschau für Einzelserver** · [Unraid](docs/UNRAID.md) · [Einstieg](docs/START.md) · [Modellkatalog](docs/MODELS.md) · [Testergebnisse](docs/ABNAHME.md) · [Sicherung](docs/OPERATIONS.md) · [Sicherheitshinweise](SECURITY.md)

In 0.7.1 bleiben hochgeladene Dateien am Eingabefeld. Du kannst eine Datei anklicken oder gleich eine Änderung beschreiben. Während die KI daran arbeitet, zeigt die [Live-Ansicht](docs/DOCUMENT-CHECKS.md) den Entwurf. Die neue Aktivitätsanzeige begleitet Suche, Antwort und Dateierstellung. Am Modellnamen lässt sich der Denkaufwand stufenweise verstellen.

Weitere Neuerungen betreffen [Projekte und die Bibliothek](docs/LIBRARY.md), [Sprachchat](docs/VOICE.md), [persönliche Erinnerungen](docs/MEMORY-CHECKS.md), [Projektaufgaben](docs/TASKS.md) und die [Verwaltung](docs/OPERATIONS.md).

**Bestehende Installation aktualisieren**

Die [integrierte Websuche](docs/RESEARCH.md) kann Suchbegriffe automatisch an öffentliche Dienste übermitteln. Die Verwaltung kann die Suche abschalten oder einen eigenen Dienst zuordnen. Das Datenbankschema bleibt gegenüber 0.2.0 unverändert. Vor dem Update Datenverzeichnis und Tresorschlüssel geschützt sichern. Bei einem Wechsel von 0.1.x auf Schema 3 können ältere Programmversionen die aktualisierte Datenbank nicht öffnen. [Änderungen](STATUS.md) · [Upgrade und Rückweg](docs/UPGRADE-CHECKS.md).

![Chatbob im dunklen Design](docs/screens/desktop/start-dark.png)

## Start mit Docker Compose

Nach dem Klonen im Projektordner ausführen. Docker mit Linux-Containern und dem Compose-Plug-in wird benötigt.

```sh
docker compose up -d --wait --build
docker compose exec app python -m server.maintenance setup-code
```

Öffne [Chatbob](http://127.0.0.1:8177/). Mit dem einmaligen Code legst du das erste Administratorkonto an. Lass die Registrierung für eine persönliche Installation geschlossen. Es sind keine Beispielkonten und keine Anbieterschlüssel im Image enthalten. Unter Windows gibt es auch `.\Start-Chatbob.ps1` und `.\Stop-Chatbob.ps1`.

Zum Pausieren und Weiterarbeiten genügen `docker compose stop` und `docker compose start`. Die Daten bleiben im Volume erhalten. **`docker compose down -v` löscht die Volumes.** Erstelle vor Versionswechseln ein [geprüftes Backup einschließlich separater Schlüsselsicherung](docs/OPERATIONS.md).

## Unraid

Eine neue Installation startet über das Unraid-Terminal. Das Skript richtet zwei DockerMan-Vorlagen ein, prüft die Images und fragt nach der Bindung des Webdienstes. Prüfe [Installationsweg und Voraussetzungen](docs/UNRAID.md) und [Skript](deploy/unraid/install.sh) vor dem Ausführen.

```bash
chatbob_script=$(curl -qfsSL --proto '=https' --proto-redir '=https' https://raw.githubusercontent.com/gottschalkfelix4-source/chatbob/v0.7.1/deploy/unraid/install.sh) && bash -c "$chatbob_script"
```

Die Images für Linux amd64 heißen `ghcr.io/gottschalkfelix4-source/chatbob:0.7.1` und `ghcr.io/gottschalkfelix4-source/chatbob-office:0.7.1`. Der Installer unterstützt auch die Archive mit Prüfsummen der [Version 0.7.1](https://github.com/gottschalkfelix4-source/chatbob/releases/tag/v0.7.1).

## Möglichkeiten

| Bereich | Einstieg |
| --- | --- |
| Chat | Modell direkt am Eingabefeld wählen, Verlauf verzweigen, Antworten vergleichen und exportieren. [Bedienung und Modelle](docs/START.md) |
| Sprache | Diktat, Vorlesen und Freisprechen mit Unterbrechung. [Sprachdienste](docs/VOICE.md) und [optionale Echtzeitverbindung](docs/REALTIME.md) |
| Dateien | DOCX, XLSX und PPTX mit versionierten Entwürfen, Datenanalyse, PDF, CSV, OCR und Zeitmarken. [Formate](docs/START.md#dokumente) · [Analyse](docs/ANALYSIS.md) · [Audio und Video](docs/TIMELINE.md) |
| Projekte | [Wissenssammlungen und Quellen](docs/KNOWLEDGE.md), [Assistenten und Vorlagen](docs/ASSISTANTS.md), [Import](docs/IMPORT.md) |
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
