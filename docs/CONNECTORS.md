# Konnektoren und persönliche Leseregeln

Chatbob verbindet ein Konto mit einer freigegebenen API- oder MCP-Funktion. Die Verwaltung richtet pro Ziel den konkreten Zugriff ein, etwa die Suche in einem Archiv. Funktionen und Risikostufen zur [Einrichtung](RESEARCH.md) muss die Verwaltung beim jeweiligen Dienst prüfen. Chatbob kann aus einem GET-Aufruf allein keine Garantie für dessen Nebenwirkungsfreiheit ableiten.

## Zugang und Diagnose

1. **Werkzeuge → Konnektoren** öffnen. Ziel, Wirkung und benötigte Rechte ansehen.
2. **Verbinden** wählen und ein eigenes, möglichst eng begrenztes Zugriffstoken hinterlegen. Chatbob speichert es verschlüsselt je Konto und Funktion. Der Dienst muss diese Art der Anmeldung unterstützen. Ein interaktiver OAuth-Dialog ist nicht enthalten.
3. **Verbindung prüfen** sendet nach Bestätigung eine Anfrage an das angezeigte Ziel. Bei statischen HTTP-Routen prüft Chatbob mit OPTIONS die Erreichbarkeit und gegebenenfalls die vom Dienst genannten Methoden. Ob die Anmeldung zum Zugriff auf die Daten berechtigt, zeigt erst der tatsächliche Aufruf. Bei dynamischen Pfaden ist eine geprüfte Eingabe nötig. Für MCP ruft Chatbob den Katalog ab, sucht die Funktion und vergleicht Eingabe- und Ausgabeschema. Der Test führt die Zielfunktion nicht aus.
4. Eine **Vorschau** erstellen, Ziel, Eingaben, Empfänger, Folgen und Kosten prüfen. Erst ein eigener Start sendet den Auftrag. Vor Ausführung prüft der Server die Sitzung, aktuelle Rechte, Freigaben, Kontingente und Versionen erneut.

Unter **Zugänge** bleiben eigene, inzwischen gesperrte Anmeldungen als nicht verfügbar erkennbar. Sie können entfernt werden. Bei einem veralteten Fenster lehnt der Server das Ersetzen oder Trennen über die dort noch angezeigte Kennung ab. Das Token selbst wird nie zurückgegeben. Trennen löscht die persönliche Anmeldung sowie zugehörige Ergebnisse, Suchindizes und Leseregeln in Chatbob. Ein beim Anbieter ausgestelltes Token muss bei Bedarf auch dort widerrufen werden.

Während eines Leseabrufs kann man den Zugang trennen. Laufende Schreibvorgänge erfordern zuerst einen Abbruch und eine Prüfung beim Ziel. Bereits gesendete Aufträge lassen sich im externen Dienst dadurch nicht rückwirkend aufheben.

## Derselbe Lesezugriff für sieben Tage

**Diesen identischen Lesezugriff für 7 Tage zulassen** ist eine persönliche Entscheidung in der Vorschau. Die Regel enthält verschlüsselt die Eingaben und gilt nur für dieselbe Kombination aus Funktion, Ziel, Versionen, persönlicher Anmeldung oder Dienstzugang, Parametern, Projekt, Gespräch, lokaler Richtlinie und gegebenenfalls veröffentlichter Version. Eine neue Vorschau und ein eigener Start bleiben erforderlich. Die Regel führt keine zeitgesteuerten oder vom Modell veranlassten Abrufe aus.

- Möglich sind ausdrücklich als lesend konfigurierte OpenAPI-GET-Aufrufe mit konfiguriertem Preis null. Der Server erlaubt höchstens 100 aktive Leseregeln pro Konto.
- Ausgeschlossen sind temporäre Gespräche, MCP, Kalender, E-Mail, Empfängerfelder, kostenpflichtige oder schreibende Aktionen. Eingaben mit erkannten Geheimnissen, Kontaktangaben, URLs, Sternchen oder mehr als 4.096 Zeichen in der JSON-Darstellung erfordern eine Einzelentscheidung. Die Erkennung erfasst nicht alle möglichen sensiblen Inhalte.
- Unter **Zugänge → Meine Leseregeln** stehen Gültigkeit und freigegebene Parameter. **Erneut prüfen** lädt die unveränderte Eingabe nur im passenden Kontext. Für andere Werte ist ein eigener Auftrag erforderlich.
- **Diese Leseregel widerrufen** betrifft nur die gewählte Kombination. Die Werkzeugkarte kann alle eigenen Regeln einer Funktion widerrufen. Der Widerruf entzieht auch die Freigabe zur Recherche mit den betroffenen Ergebnissen und entfernt deren Suchindizes. Ein späteres Neuanlegen derselben Regel macht alte Freigaben nicht wieder gültig. Das eigene Aufrufergebnis bleibt bis zur Löschung oder zum Ablauf im berechtigten Verlauf sichtbar.

## Eine bestimmte Fundstelle für die Recherche wählen

1. Bei einem erfolgreichen Lesezugriff unter **Verlauf** das Ergebnis ansehen. **Lokal durchsuchbar machen** legt auf dem Chatbob-Server einen persönlichen Suchindex mit Wortpositionen an. Dazu wird kein weiterer Dienst aufgerufen.
2. Im Rechercheplan einen oder mehrere Begriffe in **Eigene Konnektorergebnisse durchsuchen** eingeben. **Lokal suchen** liefert pro passendem Ergebnis den ersten gemeinsamen Abschnitt. Eine leere Auswahlansicht lädt zunächst nur die Namen und Metadaten.
3. Die Fundstelle auswählen und den Auszug vor dem Versand lesen. Ohne Index steht der Anfang des Ergebnisses mit bis zu 1.200 Zeichen zur Verfügung. Beim Start erhält das gewählte Modell den ausgewählten Auszug. Die lokal eingegebenen Suchwörter und der Auszug werden nicht an den Websuchdienst angehängt. Die separat im Plan stehenden Webfragen und Filter werden wie angezeigt übermittelt.

Die Auswahl berücksichtigt die letzten 50 abgeschlossenen, noch verfügbaren eigenen Aufrufe. Erforderlich sind die Rechte für das Werkzeug, seine Verbindung, Websuche und den jeweiligen Kontext. Ein im Gespräch erzeugtes Ergebnis ist an dieses Gespräch gebunden, ein ungebundenes an dasselbe Projekt oder den Bereich ohne Projekt. Lokale und temporäre Ergebnisse sind für Webrecherchen ausgeschlossen.

Die Suche vergleicht 1 bis 12 vollständige Wörter mit 2 bis 60 Zeichen nach Unicode-Normalisierung und ohne Unterscheidung der Groß- und Kleinschreibung. Eine Anfrage darf bis zu 160 Zeichen haben. Der Index über die JSON-Ausgabe enthält Abschnitte mit maximal 1.000 Zeichen und 120 Zeichen Überlappung. Pro Ergebnis gelten höchstens 6.000 Wörterbucheinträge, 16.000 Positionen und 192 KiB Indexdaten. Bei Überschreitung muss die ursprüngliche Abfrage enger gefasst werden.

## Daten getrennt entfernen

| Aktion im Verlauf | Wirkung |
| --- | --- |
| Suchindex entfernen | Entfernt die Wortpositionen. Die ursprüngliche Ausgabe bleibt lesbar. Eine frühere Auswahl über diesen Index wird auch nach dem Neuaufbau abgelehnt. |
| Ergebnis löschen | Entfernt Ausgabe und Index. Aufrufstatus, bestehende Leseregel und Anmeldung bleiben erhalten. |
| Zugang trennen oder ersetzen | Entfernt für dieses Konto alle bisherigen Aufrufe der Funktion, ihre Indizes und Leseregeln. |

Eine reguläre Ausgabe bleibt bis zu einem Tag verfügbar, eine temporäre höchstens eine Stunde. Der Suchindex liegt verschlüsselt getrennt von der Ausgabe im zugehörigen Freigabedatensatz und hat dasselbe Ablaufdatum. Die [Sicherungsbereinigung](OPERATIONS.md) entfernt aus der Kopie Aufrufe samt Indizes und befristete Leseregeln.

Chatbob prüft die gewählte Quelle beim Planen, im laufenden Auftrag und vor dem Speichern erneut. Für einen abgebrochenen Zwischenstand werden die Konnektorauszüge zurückgehalten. Ein Entzug kann bereits übermittelte Daten nicht zurückholen. Erfolgreich gespeicherte Antworten und deren Quellen sind Teil des Gesprächs und haben dessen eigene Aufbewahrung.

## Lokale Nachweise zu T22 bis T24

Im Projektordner mit installierten Abhängigkeiten und Chromium ausführen.

```powershell
$env:UV_OFFLINE = "1"
.venv\Scripts\python.exe -X utf8 -m pytest -q tests/test_tools.py tests/test_tools_lifecycle.py tests/test_research_flow.py tests/test_research.py tests/test_ops_restore.py
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vite/bin/vite.js build --outDir .local/research-ui/dist
node node_modules/@playwright/test/cli.js test -c tests/test_research_ui.config.ts test_research_ui.spec.ts test_tools_ui.spec.ts
```

Alle 69 Python-Prüfungen und neun Chromium-Szenarien mit synthetischen Konten, temporären Datenbanken und lokalen HTTP-Gegenstellen waren erfolgreich. Die Oberfläche wurde bei 360 und 1.440 Pixeln Breite geprüft. Die Fälle umfassen Einzelwiderruf, unveränderte Wiedervorlage, getrennte Löschschritte, Vorschau einer späten Fundstelle und die Prüfung einer bereinigten Sicherungskopie. Ein zweites Konto konnte weder Ausgabe noch Index des ersten lesen.

Sieben Varianten ändern während einer laufenden Websuche den Index, das Ergebnis, die Anmeldung, die Gruppenrechte, die Verbindung, das Ablaufdatum oder die zugehörige Regel. In allen sieben Fällen wurde der Modellaufruf verhindert und kein Konnektortext im gespeicherten Zwischenstand gefunden. Die lokalen Tests prüfen keine tatsächlichen Berechtigungen oder Nebenwirkungen bei einem externen Anbieter.
