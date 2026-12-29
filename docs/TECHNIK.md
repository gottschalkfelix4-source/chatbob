# Systemaufbau und eigene API

## Betrieb

Eine FastAPI-Instanz mit einem Uvicorn-Worker stellt die React-Oberfläche und die API bereit. SQLite im WAL-Modus vereint Konten, Rechte, Aufträge, Texte und Dateiversionen in einem transaktionalen Bestand. Das vereinfacht den Betrieb auf einem einzelnen Rechner. Eine verteilte Installation würde eine gemeinsame Auftragssteuerung, ein verteiltes Anbieterlimit und eine andere Speicherarchitektur benötigen.

Normaler Datenweg

1. Der Browser authentifiziert sich mit einer Sitzung. Zugriffe prüfen Kontozustand, Funktionsrecht, Objektaktion und Datenziel. Die Webanwendung erhält keine gespeicherten Anbieter-Schlüssel.
2. Die Planung bestimmt Modell, aktiven Zweig, zugängliche Quellen und Reservierung. Ein externes Ziel wird im Composer kenntlich gemacht. Ein normaler Versand bestätigt den sichtbaren Empfänger. Ein Zielwechsel im Verlauf, zusätzliche Quellen, Vergleiche und Websuche können eine separate Freigabe am Eingabefeld benötigen. Die Serverprüfung bindet diese an die geplante Anfrage.
3. Die Anwendung sendet an den ausgewählten Anbieter. Die Warteschlange serialisiert alle Anfragen pro Host im Serverprozess. Ein lokales Projekt darf auch keine externe Hilfsverbindung nutzen. Für ausdrücklich freigegebene interne Verbindungen erfolgt eine erneute Adressprüfung. Das [Netzwerkmodul](../server/network.py) blockiert Umleitungen und bindet die Auflösung an die erlaubten Adressen, siehe auch [OWASP zu serverseitigen Anfragen](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
4. Chatbob speichert Teilstände und liefert sie mit Sequenznummern per Server-Sent Events. Die Anzeige glättet die Auslieferung im Browser. Ein erneuter Seitenaufruf übernimmt den gespeicherten Stand. Ausgaben und tatsächliche Abrechnung des Dienstes können von den lokalen Schätzungen abweichen.
5. Der getrennte Office-Container erhält über einen Unix-Socket nur die Daten eines Auftrags. Er hat kein Netzwerk. [LibreOffice](https://help.libreoffice.org/latest/en-US/text/shared/guide/start_parameters.html) rendert und konvertiert. Tesseract erkennt Text, FFmpeg erzeugt Medienauszüge. Codeausführung hat einen separaten, optionalen [Dienst](CODE.md).

Der [Betriebsleitfaden](OPERATIONS.md) beschreibt Schlüsselablage, Speichergrenzen, Abhängigkeiten, TLS, Datenmigration, Sicherung und Wiederherstellung. Zum Schutz der Daten die Versionsdateien, Backups, Schlüssel und Betriebsprotokolle vertraulich behandeln. Das gleichzeitige Auslesen von Schlüsseldatei und Datenbank ermöglicht Zugriff auf gespeicherte Geheimnisse.

## API für eigene Textclients

Die [API-Anleitung](API.md) beschreibt Ablauf, Fehlerbehandlung und ein vollständiges Clientbeispiel. Die [HTTPS-Prüfung](PROXY-CHECKS.md) zeigt den Betrieb mit verschachteltem Pfadpräfix.

Bei freigegebenem API-Recht im Profil einen modellgebundenen Schlüssel erstellen. Den einmalig angezeigten Wert in der Clientumgebung aufbewahren. Basis ist `/api/v1` hinter dem optionalen URL-Präfix. Für jeden Aufruf den HTTP-Header `Authorization: Bearer <persönlicher Schlüssel>` setzen.

| Methode und Pfad | Funktion |
| --- | --- |
| GET `/scope` | Wirksame Rechte, lokale Beschränkung, Ablauf und verfügbare Modellkennungen des Schlüssels. |
| GET `/models` | Erlaubte Profile. `id` ist die lokale Modellkennung. |
| POST `/plan` | Textauftrag planen. Das Beispiel unten zeigt die Nutzdaten. Prüfe die Zieladressen und das Budget. |
| POST `/send` | Dieselben Daten senden. Bei erforderlicher Freigabe nach Nutzerbestätigung `approval` aus dem Plan hinzufügen. Das Ergebnis enthält `chat`, `question` und `answers`. |
| POST `/requests/status` | Mit `{"request":"example-turn-0001"}` nach einer unterbrochenen Übermittlung prüfen, ob der Auftrag bereits vorliegt. |
| GET `/messages/{id}` | Aktueller Stand einer eigenen Antwort. |
| GET `/messages/{id}/events?after=-1` | Ereignisse der Antwort bis zum Ende lesen. Optional `delta=true` setzen und nach einer Unterbrechung mit der letzten Sequenz erneut verbinden. |
| POST `/messages/{id}/stop` | Laufende Antwort abbrechen. |
| GET `/chats/{id}` | Eigenen API-Chat lesen. Für die Fortsetzung `chat` und die ausgewählte Antwort-ID als `parent` setzen. |
| GET `/chats/{id}/export` | Export sofern zusätzlich berechtigt. |

```json
{"request":"example-turn-0001","text":"Wie viel ist 2 + 3?","models":["lokale-modell-id"]}
```

Eine eindeutige `request`-Kennung pro logischem Auftrag verwenden. Bei einer Transportwiederholung dieselbe Kennung beibehalten. Die Plattform-API ist auf eigene Textchats begrenzt. Sie gewährt keinen allgemeinen Zugriff auf Browser-Sitzungen, Projekte oder Werkzeuge.

## Testumgebungen

- `uv run python -m tests.fixtures` erzeugt die synthetischen Dokumente. `uv run pytest -q` verwendet temporäre Datenbanken. Die UI-Suite nutzt die Testinstanz auf Loopback-Port 18177 und einen lokalen Protokoll-Dummy auf 18583. Sie enthält eigene, ausschließlich für Tests vorgesehene Zugangsdaten.
- `npx playwright test --config tests/simple.config.ts` prüft mit simuliertem externem Gateway auf Loopback die direkte Eingabe, animierte Antwort und das Stoppen auf zwei Bildschirmgrößen. Für die Zusatzsuiten siehe die jeweiligen Fachseiten.
- `uv run python -m tests.benchmark` prüft zwei Konten mit großen Verläufen, laufender Dokumentverarbeitung und einem lokalen Testdienst. `npx playwright test performance.spec.ts` misst Reaktionszeit und Tabellenänderung im Browser. Messwerte sind abhängig von Hardware, Last und Testdienst.
- `tests/test_live.py` ist eine getrennte Integration für AI Router. Nur mit zugelassener Testumgebung und temporärem `CHATBOB_TEST_KEY` ausführen. `uv run pytest -q tests/test_live.py` läuft sequenziell. Keine parallelen Testprozesse oder gleichzeitige Nutzung desselben Zugangs. Die deutsche Sprachprobe benötigt die im Test bezeichnete synthetische WAV-Datei.
- `tests/independent.py` und die [Betriebsproben](OPERATIONS-TESTS.md) nutzen separate Linux-Container. Vor dem Ausführen den lokalen Docker-Kontext und reservierte Testports prüfen.
