# Chat und geöffnete Dateien

## Bedienung

Bei 1440 × 900 Pixeln bleiben 260 Pixel für die Navigation. Die Datei erhält zunächst 55 Prozent des übrigen Platzes. Auf sehr breiten Bildschirmen erhält die Datei mehr Platz. Bei 2560 Pixeln bleiben so rund 775 Pixel für das Gespräch. Eine manuelle Einstellung gilt für diesen Browser. Auf schmaleren Bildschirmen begrenzt die Anwendung die Breite vorübergehend, ohne den gespeicherten Wert zu überschreiben.

| Aktion | Bedienung |
| --- | --- |
| Aufteilung ändern | Trennlinie ziehen oder mit Tab ansteuern. Pfeil links vergrößert die Datei, Pfeil rechts den Chat. Die Schrittweite beträgt zwei Prozentpunkte, mit Umschalt zehn. |
| Größte Dateibreite | Ende auf der Trennlinie |
| Automatische Aufteilung wiederherstellen | Doppelklick oder Pos1 auf der Trennlinie |
| Geöffnete Dateien wechseln | In der Dateileiste Pfeil links oder rechts. Pos1 und Ende wählen die erste und letzte Datei. |
| Einen Reiter schließen | Entf auf dem Reiter oder das zugehörige Schließen-Symbol. Bei offenen Änderungen greift die normale Sicherung. |
| Eine Stelle in den Chat übernehmen | Stelle markieren und **Im Chat fragen** wählen. Das Vollbild endet und die Eingabe erhält Dateiname, Markierung und Versionsnummer. |
| Im Gespräch weiterlesen | **Abschnitte** springt bei langen Antworten zur gewünschten Überschrift. **Zur neuesten Antwort** aktiviert wieder das automatische Folgen. |

Bei mittlerer Breite klappt die Navigation zunächst zur Symbolleiste zusammen. Sie lässt sich bei offener Datei wieder ausklappen. Sobald der Platz für beide Ansichten nebeneinander zu knapp wird, erscheinen oben **Chat** und **Datei**. Die Auswahl im Dokument bleibt beim Wechsel erhalten.

## Dateikarten und Freigaben

Bilder, PDF-Dateien und unterstützte Office-Dokumente zeigen nach Möglichkeit eine Miniatur der referenzierten Version. Für Office-Miniaturen muss der lokale Konverter verfügbar sein. Ohne Bild bleibt auf Anhängen das Dateisymbol sichtbar. Erzeugte Dateien können stattdessen einen kurzen Auszug aus der geprüften Dokumentansicht anzeigen. Auch bei einer fehlgeschlagenen Ansicht lässt sich der Chat weiter bedienen.

**Öffnen** und **Herunterladen** beziehen sich auf die angezeigte Version. Für den Download sind das persönliche Exportrecht und die Dateiberechtigung erforderlich. Historische Karten öffnen die damalige Version. Nach Entzug der Lesefreigabe ersetzt ein Sperrhinweis den Namen und das Vorschaubild, sobald die Anwendung den Entzug feststellt. Die offene Ansicht kontrolliert fremde Freigaben beim Wechsel und regelmäßig im Vordergrund. Eine neu erteilte Freigabe erlaubt die erneute Anzeige nach erfolgreicher Prüfung. Die Prüfung mit zwei getrennten Konten ist in [WORKDAY.md](WORKDAY.md) beschrieben.

## Lokale Prüfung

Für die Browserprüfungen müssen Chromium, WebKit und das Office-Image `chatbob-office:local` lokal vorliegen. Die Tests erzeugen temporäre Konten und verwenden synthetische Chats und Dateien. Der Browser erreicht nur den Testserver auf dem eigenen Rechner. Die Konvertierung läuft im isolierten Container ohne Netzwerk und ohne eingebundene Hostverzeichnisse. Die Tests belegen die Ports 18460 und 18461 und laufen getrennt von den Prüfungen für Barrierefreiheit und den Werktagsablauf.

```powershell
.\node_modules\.bin\vitest.cmd run web/panelSplit.test.ts web/GeneratedFile.test.ts
.\node_modules\.bin\playwright.cmd test --config tests/panels/config.ts --reporter=list
```

Im [Browserlauf](../tests/panels/panels.spec.ts) bestanden alle elf Fälle. Die drei Axe-Prüfungen der Dateireiter, Dateianhänge und Kontextansicht meldeten keine Verstöße. Die Komponententests und die Tests der Größenberechnung bestanden in allen 18 Fällen.

- Drei geöffnete Dateien behielten ihre Reihenfolge. In der Arbeitsmappe blieben 110 Prozent Zoom, B3:C3 und die ungespeicherte Änderung mit Zwischensumme 3.450 erhalten. Verwerfen stellte 3.300 wieder her.
- Nach Speichern einer Änderung mit der Summe 3.360 in Version 2 zeigte die ältere Karte weiterhin Version 1 mit 3.300. Ihr Download stimmte bytegenau mit der ursprünglichen Arbeitsmappe überein.
- Die Prüfung lud das echte Bild einer PNG-Datei und renderte mit dem lokalen Office-Dienst eine hochgeladene und eine neu erzeugte Tabelle. Schließen und erneutes Öffnen lösten keinen zweiten Modellauftrag aus.
- Die Tastaturprüfung wechselte von positiver zu negativer Bewertung und nahm sie wieder zurück. Nur **Erneut erzeugen** startete einen weiteren Auftrag. Der erste Zweig blieb erreichbar. **Verwendeter Kontext** kehrte zur auslösenden Menütaste zurück. Dateiantworten bieten keine Befehle zum Kopieren, Vorlesen oder Speichern des internen Erzeugungstexts.
- Simulierte Verweigerungen mit HTTP 403 verbargen Dateinamen, Miniaturen und Downloads. Auch die erzeugte Zusammenfassung wurde verborgen. Ein separater Fehler mit HTTP 503 prüfte den Auszug und eine weitere Frage im Chat.
- Im langen Gespräch blieb die Leseposition innerhalb einer Zeile des markierten Absatzes, auch nach einer Breitenänderung, Vollbild und Rückkehr aus der Bibliothek.
- Mobile WebKit-Prüfungen bei 360 und 768 Pixeln verwendeten Touch-Eingaben und reduzierte Bewegung. Physische Mobilgeräte, echte Bildschirmtastaturen und Hilfsprogramme wurden damit nicht geprüft. Weitere Nachweise stehen in [ACCESSIBILITY.md](ACCESSIBILITY.md).
