# Whiteboards und 3D-Vorschau

Über **Anhänge und Werkzeuge → Neues Dokument → Whiteboard** entsteht eine Zeichnung als Datei mit der Endung `.board`. Ein vorhandenes Whiteboard lässt sich über die Bibliothek öffnen oder wieder hochladen. STL- und OBJ-Dateien öffnet man über denselben Datei-Upload. Zum Zeichnen und Betrachten ist kein Modellaufruf nötig.

## Whiteboard

- Auf der weißen Fläche mit Stift, Finger oder Maus zeichnen. Für Linien, Pfeile, Rechtecke oder Ellipsen vom Start zum Ziel ziehen. Für Text zuerst auf die gewünschte Position tippen. Schriftgröße und Zeilen lassen sich später ändern.
- Eine Figur direkt oder über die Objektliste auswählen, verschieben und am Griff skalieren. Die Pfeiltasten bewegen das gewählte Objekt, mit Umschalt in Zehnerschritten. Eingabe öffnet den gewählten Text. Entfernen löscht das Objekt. Escape beendet die Auswahl.
- Farbe, Strichstärke und Füllung gelten für die Auswahl oder für das nächste Objekt. Über das Menü lassen sich Objekte duplizieren und in den Vordergrund holen. Die Suche hebt passende Beschriftungen hervor.
- Mit zwei Fingern oder über die Zoomleiste vergrößern. Die Hand verschiebt den Ausschnitt. Die Anzeige mit dem Prozentwert setzt den Zoom zurück.
- **Rückgängig** und **Wiederholen** arbeiten auf den Änderungen seit der letzten gespeicherten Version. Bei dauerhaften Dateien bleibt ein gesicherter Entwurf nach dem Neuladen erhalten. Die Anzeige in der Kopfzeile zeigt den Stand. Temporäre Dateien folgen den Regeln des temporären Chats.
- Über **Änderungen** den Vergleich prüfen. **Speichern → Version speichern** legt einen neuen Stand an. Die Wiederherstellung einer älteren Version erzeugt ebenfalls einen neuen Stand. Eine zwischenzeitlich geänderte Basis oder ein konkurrierender Entwurf blockiert das Überschreiben.
- Die normale Download-Schaltfläche liefert die weiter bearbeitbare `.board`-Datei. Das Exportmenü der Zeichenleiste liefert die angezeigte gespeicherte Version als SVG oder als PNG mit 2.400 × 1.600 Pixeln. Bei Änderungen zuerst speichern. Auswahlrahmen und Hilfsraster sind im Export ausgeblendet.

Die Arbeitsfläche hat 1.200 × 800 Einheiten. Eine Zeichnung enthält höchstens 400 Objekte und 36.000 Stiftpunkte, bis zu 2.048 je Strich. Pro Textfeld sind fünf Zeilen mit bis zu 64 Zeichen und insgesamt 240 Zeichen möglich. Pro Speichervorgang gelten höchstens 250 Änderungen, für die gespeicherte Datei 1.000.000 Byte. Sehr lange Beschriftungen werden an die Breite angepasst.

[Desktop mit Objektwahl](screens/canvas/board-desktop.png) · [Touch mit gesichertem Entwurf](screens/canvas/board-mobile.png)

## 3D-Dateien

Durch Ziehen oder mit den Pfeiltasten drehen, mit Mausrad, zwei Fingern oder Plus und Minus zoomen. **0** stellt die Anfangsansicht wieder her. Vorder-, Ober- und rechte Seitenansicht sowie die Kantenanzeige helfen beim Prüfen. Die Werte für Ausdehnung und Oberfläche beziehen sich auf die Koordinaten der Datei. Eine Längeneinheit lässt sich daraus nicht sicher ableiten.

| Format  | Geprüfte Teilmenge                                                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| STL     | ASCII mit einem vollständigen Körper oder binär mit exakter Datensatzlänge und ohne Attributdaten                                                                               |
| OBJ     | Punkte, Dreiecke und ebene konvexe Vierecke. Positive und relative Indizes sind erlaubt. Normale und Texturkoordinaten müssen gültig sein. Die Beleuchtung folgt der Geometrie. |
| Grenzen | 8 MiB, 50.000 Dreiecke nach Aufteilung, je 80.000 OBJ-Punkte, -Normalen und -Texturkoordinaten, 4.096 Byte pro Textzeile, Betrag einer Koordinate höchstens 10.000.000          |

Materialdateien, externe Verweise, zusätzliche Anweisungen und unbekannte Formate führen zur Ablehnung. Flächenlose oder numerisch verschwindende Dreiecke werden mit Hinweis ausgelassen. Mindestens eine darstellbare Fläche muss verbleiben. Der Betrachter zeigt die Geometrie schreibgeschützt. WebGL 2 nutzt einen Tiefenpuffer, die vereinfachte Canvas-Ansicht sortiert Dreiecke nach Tiefe. In dieser Ersatzansicht können sich schneidende Flächen in falscher Reihenfolge erscheinen. Die Vorschau prüft weder Maßhaltigkeit noch Druckbarkeit.

[STL mit 576 Dreiecken](screens/canvas/wheel.png) · [Dreiecksnetz](screens/canvas/wheel-edges.png) · [Touch-Ansicht](screens/canvas/wheel-mobile.png) · [OBJ ohne WebGL](screens/canvas/obj-fallback.png)

## Rechte und Datenfluss

Die Funktionen verwenden die vorhandenen Dokumentrouten, Projekt- und Dateirechte sowie Speichergrenzen. Serverseitig sind Lesen, Bearbeiten und Herunterladen getrennt. Auch für die Umwandlung zu SVG und PNG braucht das Konto das Exportrecht und die Dateiberechtigung zum Herunterladen. Der Server prüft sie vor und nach der Umwandlung. Das PNG entsteht im Browser aus dem freigegebenen SVG.

Das Whiteboard speichert ausschließlich geprüfte JSON-Daten. Der Server baut das SVG aus festen Elementen, Zahlen, Hexfarben und maskierten Texten auf. Rohe SVG-Dateien lassen sich darüber nicht hochladen. Die 3D-Vorschau erhält normalisierte Dreiecke, keine referenzierten Dateien. Keine der beiden Ansichten lädt externes Material. Bei einer ausdrücklichen Frage an einen Chat gelten dessen reguläre Prüfungen. Die Fundstellen enthalten Beschriftungen und Formbeschreibungen beziehungsweise eine Zusammenfassung der Geometrie.

## Lokale Prüfung

Für die unabhängige Prüfung die vorhandenen Entwicklungsabhängigkeiten und einen lokal installierten Playwright-Chromium verwenden. Aus dem Projektverzeichnis in PowerShell ausführen.

```powershell
uv run --frozen pytest tests/canvas -q
.\node_modules\.bin\vitest.cmd run web/canvasGeometry.test.ts
.\node_modules\.bin\vite.cmd build --outDir .local/canvas-checks/dist
.\node_modules\.bin\playwright.cmd test --config tests/canvas/playwright.config.ts --reporter=list
```

Der Browserlauf startet auf `127.0.0.1:18425` eine separate Instanz mit temporärer Datenbank, gesperrter externer Zielauflösung und synthetischen Testdateien. Er schreibt Bildschirmaufnahmen nach `.local/canvas-checks/`. Geprüft wurden neun Serverfälle, sechs Geometrie- und Eingabetests sowie sechs Chromium-Abläufe auf 1.440 × 940 und emuliertem Touch mit 360 × 800 Pixeln. Zur Browserprüfung gehören echte Zeichen- und Zoomgesten, erneutes Öffnen des Entwurfs nach Neuladen, Wiederherstellen, SVG- und PNG-Dateiinhalte sowie die Veränderung des gerenderten 3D-Bildes nach Drehung. Ein Test schaltet WebGL gezielt ab. Es gab keine externen Dienste oder echten Nutzerdaten.
