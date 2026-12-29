# Suche im Arbeitsbereich

## Finden und öffnen

Mit **Strg+K** bzw. **Cmd+K** öffnest du die interne Suche. Auf dem Smartphone findest du **Suchen** in der Navigation. Die Suche arbeitet im angemeldeten Konto. Sie ruft weder eine Suchmaschine noch ein KI-Modell auf.

* Ohne Suchwort siehst du die zuletzt geänderten Einträge. Tippe mehrere Wörter, um sie gemeinsam in einer Nachricht, Fundstelle oder einem Anzeigefeld zu finden. **„Kosten nach Abteilung“** sucht nach der zusammenhängenden Wortfolge. Groß- und Kleinschreibung spielen keine Rolle. Ein Anführungszeichenpaar begrenzt vollständige Wörter.
* Wähle **Chats**, **Projekte**, **Dateien**, **Medien**, **Aufgaben** oder **Assistenten**. Die weiteren Bereiche umfassen Vorlagen, Wissen und geteilte Momentaufnahmen. Bereiche wie Aufgaben und Wissen sind von deinen Rechten abhängig.
* **Filter** bietet Projekt, Modell, Zeitraum, Titel oder Inhalt, Dateiendung, Freigabe und Archiv passend zum Bereich an. Der Zeitraum gilt einschließlich des Endtags in deiner Zeitzone. Bei Aufgaben zählt der Tag der Erstellung. Der Modellfilter bezieht sich auf die gefundene Nachricht. Ein Dateityp wie **XLSX** lässt sich auch im Bereich **Alles** eingeben.
* Ein Klick auf das Auge zeigt mehr Text einschließlich der markierten Fundstelle. Ein Klick auf die Zeile öffnet den Treffer direkt. Bei Chatnachrichten bleibt der aktuelle Zweig erhalten, wenn er die Nachricht enthält. Liegt sie auf einem anderen Zweig, folgt die Anzeige von dort jeweils dem jüngsten Kind bis zur letzten Antwort. Die gefundene Nachricht erhält den Fokus. Im Gruppenchat springst du zum Beitrag.
* Ein Dateitreffer zeigt Version und Fundstelle. Ein Klick öffnet diese Stelle in der schreibgeschützten Quellenansicht, beispielsweise eine Tabellenzelle, ein Diagramm oder eine Textzeile. Nach einer Änderung der Version oder des Zugriffs aktualisiert sich die Liste. Prüfe den neuen Treffer vor dem Öffnen.

## Tastatur

| Tasten | Wirkung |
| --- | --- |
| ↑ und ↓ | Zwischen Eingabefeld und Treffern wechseln |
| Umschalt+Eingabe | Vorschau für die fokussierte Zeile oder den ersten Treffer umschalten |
| → und ← auf einer Zeile | Vorschau öffnen und schließen |
| Eingabe | Treffer öffnen |
| Pos1 und Ende auf einer Zeile | Erste und letzte Zeile dieser Seite fokussieren |
| Bild ↑ und Bild ↓ auf einer Zeile | Vorige oder nächste Seite mit bis zu 25 Treffern laden |
| Esc | Dialog schließen |

## Zugriffsgrenzen

Suchbegriffe gehen per POST an die eigene Chatbob-Instanz. Die Oberfläche zeigt beim Tippen, bei Netzwerkverlust und nach einem fehlgeschlagenen Abruf keine veralteten Ergebnisse. Bei einem Fensterwechsel oder einer erneuten Verbindung fragt sie Daten neu ab. Eine sichtbare Liste und geöffnete Filter werden alle fünf Sekunden aktualisiert. Der Server prüft unmittelbar vor der Ausgabe der Treffer sowie bei der Vorschau und dem Sprung erneut die Berechtigungen. Eine bereits gelesene oder kopierte Information lässt sich damit nicht zurückholen.

Ein Anzeigerecht an einer Datei kann den Namen sichtbar machen. Für Textfundstellen sind das Nutzungsrecht an der Datei und die Funktion **Wissen** erforderlich. Durchsucht werden die erschlossenen Abschnitte der aktuellen Fassung. Frühere Versionen, temporäre Chats, private Assistententests, laufende Antworten und interne Daten aus Datei- und Bearbeitungsaufträgen bleiben außerhalb der Suche. Für Anhänge, persönliche Informationen und abgeleitete Antworten gelten die Sichtbarkeitsregeln des Chats. Aufgaben werden nur anhand des Titels, für den Eigentümer und mit dem erforderlichen Projektzugriff angezeigt.

Der Server liest sichtbare Inhalte bei jeder Suche neu. Dadurch existiert kein zusätzlicher Volltextindex mit einer zweiten Kopie der Inhalte. Eine Suche ohne Treffer kann bei umfangreichen Beständen länger dauern. Die Seitennavigation arbeitet mit einer stabilen Reihenfolge bei gleichen Änderungszeiten. Zwischen zwei Abrufen können Änderungen die Reihenfolge verschieben. Es gibt keine globale Trefferzahl über verborgene Einträge.

## Reproduzierbare lokale Prüfung

Die isolierten Testserver nutzen die Ports 18460 und 18461. Der im synthetischen Testkatalog eingetragene Modellendpunkt ist gesperrt. Die Browserläufe verwenden synthetische Dateien und Konten. Für den mobilen Test muss die zu Playwright passende WebKit-Version lokal vorhanden sein.

```powershell
uv run --offline --frozen python -m pytest -q tests/test_workspace_search.py tests/test_search_access.py tests/test_boundaries.py tests/test_task_projects.py tests/test_documents.py
npm.cmd test -- web/SearchBranches.test.ts web/SearchParagraph.test.ts web/GeneratedFile.test.ts web/comparisonModel.test.ts web/messageStream.test.ts
node_modules/.bin/playwright.cmd test --config tests/search_checks/config.ts --reporter=list
node tests/search_checks/branches.mjs
```

Der letzte Befehl nutzt Node.js 24. Er vergleicht den Abstieg im Nachrichtenbaum und die Ermittlung der Geschwister jeder Nachricht vor und nach der Umstellung auf Verzeichnisse nach ID. Die Messung läuft auf sieben frisch erzeugten Listen je Verfahren nach einem Aufwärmdurchlauf. Für die zusätzliche Browserreihe lassen sich an den Playwright-Befehl **-g Langer --repeat-each=3** anhängen.

Im lokalen Durchlauf bestanden alle 47 API-Prüfungen, 61 Komponententests und 11 Browserfälle. Die Fälle zu T05 und T18 decken den Entzug einer Dateifreigabe vor dem Öffnen und bei sichtbarer Vorschau ab, dazu die leere Folgeseite nach Projektentzug, einen Sprung in einen isolierten Gruppenchat und das Verschwinden des Beitrags nach Rechteentzug. Das Archiv und die Seitengrenzen wurden mit 1.200 Chats und 3.600 Nachrichten bei gleichem Änderungszeitpunkt geprüft. Im Browser standen 332 Projekte zur Auswahl. Die WebKit-Prüfung verwendete eine simulierte Touch-Ansicht mit 375 × 720 Pixeln und öffnete dieselbe Excel-Datei einmal an einer Zelle und einmal am Diagramm. Axe fand in der erweiterten Desktop- und Mobilvorschau keine Verstöße in den geprüften Regeln. Ein physisches Mobilgerät war nicht beteiligt.

| Lokale Messung | Vorher | Mit Änderungen |
| --- | ---: | ---: |
| 4.096 Nachrichten, reine Zweignavigation, Median aus sieben Läufen | 125,00 ms | 1,19 ms |
| 512 Nachrichten, Klick bis zum sichtbaren fokussierten Treffer, Median aus drei Chromium-Läufen | 1.070 ms | 893 ms |
| 512 Nachrichten, Zweigwechsel bis zum letzten gerenderten Beitrag, Median aus drei Chromium-Läufen | 853 ms | 627 ms |

Die Browserzeit umfasst Oberfläche, lokale Anfragen und Playwright-Prüfungen. Sie schwankt je nach Last und Gerät. Die Regression prüft das Verhalten und die Zahl der Zugriffe auf Nachrichtenbezüge unabhängig von der Laufzeit des Rechners. Bei mehr als 100 Nachrichten wird das vollständige Aktionsmenü erst beim Öffnen geladen. Texte mit Markdown sowie laufende Antworten und Quellenverweise behalten ihren bisherigen Renderer.
