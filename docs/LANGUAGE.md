# Sprache und regionale Formate

Die Schaltfläche **English** auf der Anmeldeseite wechselt die Oberfläche. Die dauerhafte Einstellung liegt unter **Einstellungen → Profil → Bedienoberfläche**. Daneben lassen sich Zahlen und Datum, Zeitzone, Wochenbeginn und Einheiten wählen. Unter **Antworten** wird die gewünschte Antwortsprache eingestellt, unter **Sprache** die Spracherkennung.

Beispielsweise lässt sich Chatbob auf Englisch bedienen, während Zahlen deutsch formatiert werden, die Spracherkennung auf Deutsch arbeitet und Aufgaben in New Yorker Ortszeit geplant werden. Eine explizit genannte Region wie „Berlin time“ gilt nur für die betreffende Aufgabe. Die Auswahl der Antwortsprache ist eine Anweisung an das gewählte Textmodell. Wie zuverlässig ein Modell ihr folgt, hängt vom jeweiligen Modell ab.

## Anzeige und Daten

- Zahlen und Datumsanzeigen nutzen das gewählte regionale Format. Das gilt auch für Modellgrenzen, Ergebnisvergleiche, Office-Diagramme, Auswertungen und Quellenkarten.
- Beim Import von CSV und TSV sowie bei der Analyse wird das Dezimalzeichen der gewählten Region vorgeschlagen. Explizite Dateioptionen bleiben erhalten. Die Formelzeile verwendet den tatsächlichen Zellinhalt. Zahlen in Formeln, Quelltext und Dateinamen werden nicht umgeschrieben.
- Reine Kalenderdaten in Tabellen behalten ihren Tag auch westlich von UTC. Zeitpunkte in Verlauf und Zeitplanung folgen der eingestellten Zeitzone.
- Häufige Meldungen zu Anmeldung, Zugriff, Modell, Kontingent, Dateien, Medien und Terminen werden lokal über `web/errorMessages.ts` übersetzt. HTTP-Status, Feldpfade, Uhrzeiten und Supportcodes bleiben erhalten. Unbekannte Diagnosen, Eigennamen und Inhalte aus Dateien oder Modellantworten können weiterhin in ihrer Ursprungssprache erscheinen.

## Nachweis

```powershell
.\node_modules\.bin\vitest.cmd run web/errorMessages.test.ts web/VersionCompare.test.ts
.\node_modules\.bin\playwright.cmd test --config tests/language/config.ts
```

Der Browserlauf erstellt eine temporäre Datenbank und verwendet nur lokale Testdienste auf den Ports 18460–18462. Die Tests laufen nacheinander. Das virtuelle Mikrofon bleibt in dieser Suite deaktiviert.

| Prüfung | Beobachtung |
| --- | --- |
| Anmeldefehler und Wechsel Deutsch/Englisch | Meldung wechselt auf der offenen Seite, Fokus kehrt zur Korrektur zurück |
| Profil, Suche und Tastenkürzel | Einstellungen bleiben nach Neuladen getrennt erhalten, Escape stellt den Eingabefokus wieder her |
| Mobile Erinnerung, 375 × 720 | Die nicht vorhandene Berliner Ortszeit am 30. März 2031 um 02:30 löst eine englische Rückfrage aus. Nach „Shift“ lautet die Vorschau 01:30 UTC. Abbruch speichert keine Aufgabe. |
| Server- und Streamfehler | Supportcode am HTTP-Fehler und HTTP-Status der synthetischen Modellablehnung bleiben sichtbar |
| Lokale Auswertung von 1.200 CSV-Werten | Gesamtwert in der Quellenkarte und nach Sprung zum markierten Bereich beträgt `23.976,12345` für Deutschland und `23,976.12345` für Großbritannien. Der Test prüft auch den Mittelwert, die Teilsumme im Diagramm und die Datentabelle. |
| Region Deutschland, Schweiz und Großbritannien | In der Browserzone Los Angeles bleibt der 4. Juli 2031 im Raster und im barrierefreien Namen der Zelle gleich. Die geänderte Dezimalzahl bleibt nach Speichern als neue Version ein Zahlenwert. |

Beide vollständigen Durchläufe der acht Chromium-Fälle bestanden. Drei Axe-Prüfungen je Durchlauf fanden in der Anmeldekorrektur, der englischen Startansicht und der mobilen Zeitumstellungswarnung keine Verstöße. Die diagnostischen und versionsbezogenen Unit-Tests bestanden in 33 Fällen. Ergänzende deutsche Tastatur-, Touch-, Kontrast- und Zoomprüfungen stehen in [ACCESSIBILITY.md](ACCESSIBILITY.md).
