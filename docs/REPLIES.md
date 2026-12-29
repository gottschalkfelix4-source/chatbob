# Antwort, Aktivität und Wiederanbindung

## Unterbrechungen in 0.8.0

Bei rasch eintreffenden Textstücken bündelt der Server Schreibzugriffe. Bleibt die nächste Ausgabe aus, übernimmt die laufende Auftragsprüfung noch ausstehende Zeichen. Der Server prüft den Zugriff erneut, bevor er sie speichert. Bereits sichtbarer Text bleibt beim Stoppen erhalten. Der [Regressionstest](../tests/test_chat.py) hält die Modellantwort nach drei direkt aufeinanderfolgenden Textteilen an und prüft das Ergebnis vor und nach dem Stoppen.

Nach einer Netzpause lädt der Browser den Verlauf und verbindet sich wieder mit derselben Antwort. Die Daten können in umgekehrter Reihenfolge eintreffen. Der Browser vergleicht deshalb zusätzlich die laufende Nummer derselben Nachricht. Neue Zweige, entfernte Nachrichten und Zugriffssperren aus dem Verlauf gelten weiterhin. Eine inzwischen gesperrte Nachricht bleibt auch dann verborgen, wenn eine ältere Abfrage unmittelbar danach noch Text liefert.

Die [Browserprüfung](../tests/output/reply.spec.ts) hält eine ältere Abfrage zum Wochenplan zurück. Sie gibt den Stand von Montag erst frei, wenn Dienstag bereits sichtbar ist. Dienstag muss sichtbar bleiben und der Stream anschließend Mittwoch ergänzen. Ein zweiter Test liefert die letzten beiden von 45 Abschnitten direkt hintereinander und wartet vor dem Schlusssatz, bis Abschnitt 45 beim Leser angekommen ist.

## Im Chat

„Denke nach“ erscheint nach der bestätigten Annahme der Nachricht an der Stelle der Antwort. Vorher prüft die Anwendung die Anfrage. Ein externer Modellwechsel erfordert weiterhin die vorgesehene Freigabe. Die Darstellung für die kurze Zeit zwischen Empfangsbestätigung und dem Laden des Chats bleibt auf das aktuelle Konto, Gespräch und Antwortziel beschränkt. Sie fügt dem Verlauf und dem Modellkontext keine Nachrichten hinzu.

Nach Abschluss steht über der Antwort eine graue Kurzzeile mit Pfeil. „2s nachgedacht“ erscheint nur, wenn der Server eine Denkphase mit Start und anschließendem Phasenwechsel aufgezeichnet hat. Ab 1.000 ms zeigt die Zeile deren gerundete Sekunden. Diese Zeit beschreibt die registrierte Wartephase vor der Ausgabe. Sie ist keine Messung interner Gedankengänge. Die gesamte Auftragsdauer, die Websuche und die Ausgabezeit zählen dafür nicht. Bei fehlenden, ungültigen oder möglicherweise gekürzten Phasenwerten sowie unter einer Sekunde steht dort je nach Vorgang etwa „Im Web gesucht“, „Datei erstellt“ oder „Antwortdetails“.

Mit Klick, Eingabe- oder Leertaste öffnet sich die Aktivität. Sie enthält die Anzahl protokollierter Schritte, deren Zeiten und gegebenenfalls die Gesamtdauer. Dauer und Zeitpunkt der ersten Ausgabe beruhen auf Servermessungen. Die erste Ausgabe beim Modell kann früher stattfinden als die Darstellung im Browser. Der Verlauf zeigt bekannte Arbeitsschritte, optional einen geprüften Hostnamen und ein Dateiformat. Rohereignisse, Suchbegriffe und interne Modellüberlegungen erscheinen hier nicht. Der Server behält höchstens 96 Schritte einer Antwort.

* Häufig wechselnde Einzeiler und Fließtext führen zu einer ruhigen Beschriftung. Die Anzeige wechselt zwischen „Schreibt“ und „Schreibt Code“, wenn die neue Art der Ausgabe 220 ms Bestand hat. Jeder neue Serverabschnitt beginnt diese Prüfung erneut, auch wenn der Browser einen kurzen Zwischenschritt übersprungen hat. Die Zeiten im Verlauf bleiben unverändert. Eine Dateivorschau, die Quellen und ein Fehler können auch ohne Antworttext erscheinen.
* Beim automatischen Öffnen des Editors verschiebt sich die laufende Beschriftung einmalig in 210 ms an ihre neue Position. Reduzierte Bewegung deaktiviert diese Verschiebung, den Schimmer und die zeichenweise Ausgabe. Beim Wechsel in einen bereits besuchten Zweig erscheint der gespeicherte Text sofort.
* Die Aktivität bietet vorhandene Belege sowie bis zu acht Eingabe- und acht Ausgabedateien direkt an. Dateinamen und Verweise erscheinen nach erneuter, kontobezogener Zugriffsprüfung. Das Öffnen verwendet die referenzierte Version. Weitere Eingaben stehen im verwendeten Kontext.
* Ein Codeblock bietet Zeilenumbruch, Öffnen, Download und Kopieren. Das Öffnen startet keine Codeausführung. Kurze Formelblöcke mit eindeutiger Kennzeichnung oder vollständigen Begrenzern können zusätzlich eine Formelansicht erhalten. „Formel als Code anzeigen“ öffnet den ursprünglichen Block. Ungültige Formeln, Tabellenfunktionen, ungeeignete Befehle und lange Blöcke bleiben als Text erhalten.

## Verbindung und Stopp

Beim Verbindungsabbruch bleibt der bisherige Text erhalten. Die Anwendung schließt den alten Ereigniskanal und liest nach der Rückkehr denselben Auftrag ab einem frisch autorisierten Gesamtstand. Erst dann gelten wieder passende Textzusätze. Lücken, veraltete Verbindungen, falsche Ziele oder beschädigte Ereignisse ergänzen keinen Text. Ein Berechtigungsentzug beendet den Kanal. Der Browser verschickt beim Wiederverbinden keine neue Modellanfrage.

„Stoppen“ beendet den laufenden Auftrag. Nach einem erneuten Laden bleibt der erreichte Teilstand sichtbar. Das Bearbeiten einer Frage und die bewusste Neuerzeugung wählen einen eigenen Zweig. Beim Weitersenden geht ausschließlich dessen freigegebener Kontext an das gewählte Ziel.

## Reproduzierbare lokale Prüfung

Die [Browserfälle](../tests/output/reply.spec.ts) bauen die Web-App unter `.local/output-checks/dist` und verwenden den [temporären Testserver](../tests/output/server.py) auf Port 18461. Konten, Chat, HTML-Seite, Suchtreffer und Belege sind synthetisch. Der Anwendungscode bearbeitet Markdown, Serverereignisse, Suche, Quellen und Excel-Dateien. Die Dienste liefern kontrollierte Antworten im Testprozess. Browseranfragen an andere Ursprünge sind blockiert. Die Zwischenablage ist ein Testobjekt. Der Test erfordert lokal installierte Projektabhängigkeiten und Playwright mit Chromium und WebKit.

```powershell
uv run --offline --frozen python -m pytest -q tests/test_reply_output.py tests/test_message_stream.py tests/test_chat.py tests/test_comparisons.py
npm.cmd test -- web/AnswerActivity.test.ts web/messageStream.test.ts web/watchMessage.test.ts web/markdownCode.test.ts web/streamMotion.test.ts web/SearchParagraph.test.ts web/GeneratedFile.test.ts
node_modules/.bin/playwright.cmd test --config tests/output/config.ts --reporter=list
```

Die Umgebungsvariable `CHATBOB_OUTPUT_SHOTS=1` aktualisiert die hier verlinkten synthetischen Bilder beim Browserlauf.

### Messergebnisse

Die Werte stammen aus lokalen Testläufen auf derselben Entwicklungsmaschine. Sie beschreiben die kontrollierten Fälle und sind keine Zusage für andere Rechner, Dienste oder Netze.

| Ablauf | Vor der Korrektur | Nach der Korrektur |
| --- | --- | --- |
| 190 ms zusätzlich für die Vorprüfung und 260 ms für den Chatabruf | Der Status verschwand 321 ms und wechselte von y 422 auf y 188. | Ab Empfangsbestätigung durchgehend genau eine Anzeige bei x 466 und y 188. Höhe 32 px bis zum Ende. |
| 375 px breite Recherche | Die erste Statuszeile verschob sich um 2 px. | Suche, HTML-Abruf, Auswertung und Schreiben blieben bei x 12 und y 219. Höhe 40 px. |
| Schrift im Schimmer | Im 100 px breiten Schriftzug „Schreibt Code“ fehlten links bis zu 18 px. | Die tatsächlich gezeichneten Pixel beginnen und enden bei allen drei Messpunkten mit 1 px Abstand zum Rand. |
| Verzögerter Markdown-Baustein mit 940 ms zusätzlicher Latenz | 61 Bilder mit sichtbaren Formatierungszeichen vor dem Überschriftenwechsel. | Kein einzelnes Bild mit roher Überschrift. |
| Fünf kurze Python-Beispiele und ein längeres Beispiel | 14 direkte Beschriftungsstände. | Vier Beschriftungsstände, alle 14 protokollierten Schritte aufklappbar. |
| Schneller Rücksprung in zwei abgeschlossene Zweige | 34 Bilder mit erneutem Schreibstatus. | Kein erneuter Schreibstatus. |
| Seitliche Live-Tabelle | Ein Sprung von x 466 auf x 298. | Ein gleichgerichteter Übergang über 13 gemessene Positionen. |

Der Kurzbeispieltest wurde viermal wiederholt. Die lokale Testquelle wechselt nach jeweils 115 ms zwischen Einzeilern und Fließtext. Das liegt über zwei 55-ms-Speicherintervallen und unter dem 220-ms-Fenster für den Beschriftungswechsel. Die Anzeige blieb in allen vier Läufen bei vier Zuständen, während der Verlauf alle 14 Schritte enthielt. Bei noch schnelleren Quellen können mehrere Ausgaben bereits vor dem Speichern zusammenfallen.

Der Langtest enthält 45 Abschnitte mit 28.981 dargestellten Zeichen. Er prüft die Leserposition beim Zurückscrollen, den Sprung zum 27. Abschnitt und die Rückkehr zum Ende. In einem lokalen Durchlauf lagen 95 Prozent der sichtbaren Textänderungen höchstens 18 ms auseinander. Längere Pausen zwischen Serverausgaben können hinzukommen. Das Maß beschreibt Textänderungen, keine garantierte Bildrate.

T07 trennt das Netz im laufenden Chat, verbindet wieder, lädt die Seite, stoppt und lädt erneut. Die Prüfung erwartet genau einen Versand und einen Generatoraufruf. Weitere Fälle decken Fehler vor und nach dem ersten Text, Belege ohne Modelltext und den direkten Übergang zur Excel-Datei ab. T08 prüft Bearbeiten, Modellwechsel, alte Zweige, aktiven Kontext und den abgebrochenen Wechsel an ein als extern markiertes Ziel. Zwei automatische Axe-Prüfungen betreffen Code mit Formel sowie mobile Quellen und Aktivität. WebKit simuliert eine schmale Touchansicht. Ein physisches Gerät und Live-Anbieter waren nicht beteiligt.

## Geprüfte Ansichten

* Im Dunkelmodus zeigen [die laufende Denkphase](screens/output/desktop/thinking.png) und [die fertige Antwort](screens/output/desktop/answer.png) dasselbe Gespräch. Die Testquelle hält den echten Serverabschnitt absichtlich etwas länger als eine Sekunde offen. Der Browser vergleicht die gerundete Anzeige mit der sekundengenauen Angabe einschließlich Nachkommastellen in der geöffneten Zeitleiste.
* Am Desktop zeigen [Code](screens/output/desktop/code.png), [Live-Tabelle](screens/output/desktop/draft.png) und [Verlauf mit Dateiversion](screens/output/desktop/history.png) die weiteren Zustände.
* Auf dem Smartphone zeigen [HTML-Abruf](screens/output/mobile/research.png), [Quellen](screens/output/mobile/evidence.png) und [Formel mit Quelltext](screens/output/mobile/formula.png) die schmale Ansicht.

## Schrittweise eintreffende Formatierung

In der laufenden Ansicht formatiert Chatbob kurze Fettschrift, Hervorhebungen, Inline-Code und einfache Tabellenköpfe auch dann, wenn die Markierungen auf mehrere Pakete verteilt sind. Nur der letzte Abschnitt erhält eine vorläufige Darstellung. Bei längeren oder mehrdeutigen Konstruktionen kann bis zum Abschluss die ursprüngliche Schreibweise sichtbar bleiben. Die abgeschlossene oder gestoppte Antwort verwendet immer den tatsächlich empfangenen Text.

Zwei zusätzliche Browserfälle halten die Ausgabe nach halben Wörtern, einem einzelnen schließenden Sternchen, einem unvollständigen Spaltennamen und der halben Trennzeile an. Geprüft werden Zellinhalt und Formatierung sowie der kopierte Originaltext vor und nach dem Neuladen, jeweils mit vollständiger Antwort und mit Abbruch. Alle 17 Fälle der Ausgabekonfiguration bestanden.
