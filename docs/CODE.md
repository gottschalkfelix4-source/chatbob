# Isolierte Codeausführung

Über **Plus → Code-Arbeitsbereich** lassen sich Quelltext und statisches HTML prüfen. Für Python und JavaScript gibt es einen optionalen Dienst. Die HTML-Ansicht verwendet eine Inhaltsliste, eine restriktive Content Security Policy und ein isoliertes iframe. Eingebettete Skripte und externe Ressourcen bleiben abgeschaltet.

## Interaktive Vorschau

Im leeren Arbeitsbereich **Beispiel laden · Interaktiver Kostenrechner** wählen. Regler und Zahlenfelder verändern die angezeigten Monats- und Gesamtkosten. Der JSON-Editor links oder auf schmalen Geräten darüber ändert die **Definition**. Änderungen der Regler bleiben in der Vorschau. **Als Datei öffnen** führt zur Erstellung einer versionierten JSON-Datei. Im Dokument lässt sich zwischen **Interaktiver Rechner** und **Editor** wechseln. Versionsvergleich, Wiederherstellen, Export und markierungsbezogene Fragen stehen über die vorhandenen Dokumentfunktionen zur Verfügung.

Das Datenformat `calculator.v1` akzeptiert bis zu 16.384 Zeichen und je zwölf Eingabefelder und Ergebnisse. Eingaben haben eine ID, Bezeichnung, Unter- und Obergrenze, Schrittweite und Startwert. Ein Ergebnis verbindet zwei zuvor definierte IDs mit `+`, `-`, `*` oder `/`. Die Einheit ist optional. Ungültige Eingaben, Überläufe und Division durch null ergeben einen Strich. Die Vorschau rechnet lokal mit JavaScript-Zahlen. Für verbindliche Abrechnungen sind deren Rundungsgrenzen zu beachten. Skripte, externe Datenquellen und freie Ausdrücke sind im Format ausgeschlossen.

## Aktivieren

```sh
docker compose --profile code up -d --build --wait
```

Die Verwaltung muss Codeausführung zusätzlich erlauben und das Konto benötigt das Funktionsrecht `code`. Sichtprüfung und Bestätigung vor jedem Auftrag sind erforderlich. Das Öffnen einer Datei und Modellantworten starten keinen Prozess. Die Unraid-Grundinstallation enthält den optionalen Dienst nicht.

Der [Build](../deploy/code_build.py) prüft die fest hinterlegten Hashwerte der Laufzeitdateien. Er verwendet [Wasmtime](https://github.com/bytecodealliance/wasmtime/releases/tag/v52.0.1), einen [inoffiziellen CPython-WASI-Build](https://github.com/brettcannon/cpython-wasi-build) und [QuickJS-ng](https://github.com/quickjs-ng/quickjs/releases/tag/v0.19.0). Hinweise zum [Sicherheitsmodell von Wasmtime](https://docs.wasmtime.dev/security.html) sind bei Updates wichtig.

## Eingrenzung

Der [Worker](../deploy/code_worker.py) erhält Programm und ausgewählte Texte über einen Unix-Socket. Sein Container hat kein Netzwerk, kein Datenbankvolume und kein Docker-Socket. Es gibt keinen freien Host-Dateizugriff. Gastprogramme erhalten die ausdrücklich ausgewählten Inhalte aus demselben Projekt als `files`. Für Python ist die Standardbibliothek schreibgeschützt verfügbar.

Pro Auftrag gelten 65.536 Zeichen Quelltext, bis zu fünf aktuelle Textdateien mit jeweils höchstens 256 KiB und 1 MiB für die gesamte serialisierte Eingabe. Zusätzlich gelten Speicher-, Ausgabe-, Zeit- und Rechenlimits. Es gibt keine Paketinstallation. Prüfe fremden Code auch bei aktiver Isolation. Kritische Daten sollten nicht in nicht vertrauenswürdige Programme eingegeben werden.

Das Programm kann den Inhalt zugeordneter Dateien vollständig ausgeben. Deshalb benötigen diese und eine im Editor geöffnete Ausgangsdatei das Nutzungs- und Downloadrecht sowie die Exportberechtigung. Temporäre oder bereichsfremde Dateien scheiden aus. Im Modus **Nur Projektwissen** bleibt eine Offline-Ausführung mit passenden Projektdateien möglich. Eine Ausgangsdatei wird nicht automatisch als zusätzlicher Datensatz übergeben.

Die Bestätigung ruft zunächst `POST /api/code/plan` auf. Die einmalige Prüfung gilt fünf Minuten und bindet Sitzung, Projekt, Programm, Sprache und Auswahl einschließlich Namen, Versionen und Inhalt. `POST /api/code/run` verlangt dieselben Angaben, `reviewed: true` und die Freigabe. Die Reservierung zählt während des Laufs zum Kontingent. Rechte und Dateistand werden auch während des Wartens und vor Rückgabe der Ausgabe kontrolliert. Standard- und Fehlerausgabe umfassen zusammen höchstens 64 KiB. Der Prüfvermerk und das Audit enthalten weder Programmtext noch Dateiinhalte oder Ergebnisse.

## Lokale Funktionsprüfung

```powershell
uv run --frozen --offline python -m pytest -q tests/test_code_review.py tests/test_analysis.py tests/test_analysis_details.py tests/test_csv_import.py tests/test_browser_space.py
node node_modules/vitest/vitest.mjs run web/codeCalculation.test.ts
node node_modules/vite/bin/vite.js build --outDir .local/workspace-checks/dist
node node_modules/@playwright/test/cli.js test -c tests/workspace_checks/playwright.config.ts
```

Diese Prüfung verwendet eine temporäre Datenbank und synthetische Dateien auf dem lokalen Port 18435. 37 Serverprüfungen, drei Tests für den Rechner und sechs Chromium-Abläufe betreffen die drei Arbeitsbereiche. Die Code-Gegenstelle prüft die tatsächliche übergebene Auswahl und gibt eine feste Zeichenfolge zurück. Der Lauf prüft die Freigabe, Kontingente und Darstellung.

Die separate [HTTPS-Prüfung](PROXY-CHECKS.md) übergibt eine ausdrücklich freigegebene synthetische Datei über den echten Unix-Socket an den netzlosen WASI-Worker. Python und JavaScript ergaben jeweils die erwartete Summe 42. Eine nachträglich veränderte Auswahl und die Wiederverwendung einer Freigabe wurden abgelehnt. Die Prüfung umfasst keine Ausführung fremder Programme.

## Gegenprobe

```sh
docker build -f deploy/code.Dockerfile -t chatbob-code:dev .
uv run python -m tests.code_isolation
```

Der Test verwendet Wegwerfcontainer. [Die Browserprobe](../tests/code_ui.mjs) ist für eine gesonderte neue Installation auf Port 18657 mit synthetischen Konten vorgesehen. Sie darf nur gegen einen leeren Testarbeitsbereich laufen.
