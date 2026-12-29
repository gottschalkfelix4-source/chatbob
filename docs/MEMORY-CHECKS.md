# Persönliches Gedächtnis · §10 und T17

## Ausdrückliche Aufträge

Im privaten Chat öffnet „Merk dir, dass ich Beträge in Euro sehen möchte“ einen bearbeitbaren Vorschlag. „Bitte ändere meine Währung von Euro auf CHF“ sucht nach der bisherigen Währung und zeigt vor dem Speichern die Korrektur an. „Vergiss meine bevorzugte Währung“ öffnet die Löschvorschau. „Was weißt du über mich?“ zeigt die persönlichen Einträge.

Der Browser erkennt die Befehle lokal. `POST /api/memory/intent` liest ausschließlich die eigenen Einträge und löst den Auftrag ohne Modell und ohne Schreibvorgang auf. Die anschließende Bestätigung nutzt die bestehenden Speicher- und Löschwege mit Versionsprüfung. Für die Löschung prüft der Server zusätzlich, ob die angezeigten Auswirkungen noch aktuell sind. Eine widersprüchliche Angabe kann nicht still als neuer Eintrag gespeichert werden. Die Regeln für automatische Übernahme bleiben unverändert.

Die Erkennung nutzt feste Sprachmuster. Bei freien Formulierungen hilft die Stichwortsuche. „Ändere das“ verlangt eine Auswahl. Bei aktivem Dokument bleiben allgemeine Anweisungen wie „Ändere die Sprache der Tabelle“ bei der Datei. Projekt- und temporäre Chats sind als persönliche Quellen ausgeschlossen. Ein allgemeiner Löschwunsch führt zu keiner Sammellöschung.

## Lokale Prüfung

Die Tests verwenden temporäre Datenbanken, synthetische Konten und einen lokalen Modell-Ersatz. Sie benötigen keine externen Dienste.

```sh
python -m pytest -q tests/test_memory_intent.py tests/test_memory_privacy.py tests/test_personal.py
node node_modules/vite/bin/vite.js build --outDir .local/memory-browser/dist
node node_modules/@playwright/test/cli.js test -c tests/memory-browser/intent.config.ts
node node_modules/@playwright/test/cli.js test -c tests/memory-browser/playwright.config.ts
```

Die 18 Python-Tests prüfen unter anderem Kontentrennung, Konflikte, veraltete Änderungen, Pausen und die Herkunft gespeicherter Einträge. Der neue Browserlauf prüft die Trennung von Dokumentbefehlen und die Folge Merken, Korrigieren und Vergessen. Dabei dürfen keine Anfragen an `/api/plan` oder `/api/send` ausgelöst werden.
