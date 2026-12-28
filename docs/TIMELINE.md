# Audio und Video in der Bibliothek

Eine WAV-, MP3-, Ogg-, MP4- oder WebM-Datei aus dem Chat oder der Bibliothek öffnen. **Vorschau** spielt die ausgewählte Version im Browser ab. Die Wiedergabe hängt von den unterstützten Codecs ab. **Versionen** öffnet andere gespeicherte Stände. Mit einem Klick auf eine Zeitmarke springt der Player zur passenden Stelle. **Im Chat fragen** übernimmt die Auswahl für die nächste Frage. Für Medien ohne Text zuerst eine Tonspur oder einzelne Standbilder auswerten.

## Tonspur und Untertitel

1. **Transkribieren** wählen. Optional Deutsch oder Englisch festlegen. Bei automatischer Erkennung entscheidet der Sprachdienst für jeden Abschnitt einzeln.
2. **Versand prüfen** bereitet die Tonspur lokal auf. Die Vorschau zeigt Datei, Version, Ziel, Modell, Abschnitte, Anzahl der Anfragen und Preis, soweit er eingerichtet ist.
3. **Senden und speichern** überträgt die Abschnitte einzeln nacheinander. Bei Video geht nur die Tonspur an den Sprachdienst. Hochgeladene Dateinamen und eingebettete Metadaten entfallen.
4. Eine Zeitmarke anklicken, um den zugehörigen Abschnitt anzuhören. **Untertitel (.vtt)** speichert die erkannten Abschnitte als WebVTT-Datei, sofern das Konto exportieren und die Datei herunterladen darf.

Die Zeitangaben entsprechen den Grenzen der Tonabschnitte. Sie sind auf etwa 30 Sekunden genau. Wörter an Schnittstellen können fehlen. Ein sehr kurzer Rest von höchstens 0,1 Sekunden wird an den letzten Clip angefügt. Leere Erkennungen bleiben ohne Untertitel. Bei durchgehend leerem Ergebnis bleiben vorhandene Zeitmarken erhalten. Die Untertitel und Transkripte sollten vor Weitergabe geprüft werden.

Ein erneuter Durchlauf ersetzt die bisherigen Sprachmarken dieses Medienstands. Ältere Transkripte aus der bestehenden Schnittstelle erscheinen mit Startzeit null und ohne Endzeit. Für einen WebVTT-Export die Tonspur erneut mit Zeitmarken auswerten.

## Einzelbilder auswerten

Bei MP4 und WebM mit erkannter Videospur **Standbilder untersuchen** wählen. Im Player die gewünschte Stelle aufrufen und **markieren**. Bis zu sechs ganzzahlige Zeitpunkte unter zehn Stunden sind pro Durchlauf möglich. Bildmodell und Frage festlegen. Die Prüfung zeigt Vorschaubilder, vollständige Anweisung, Kosten und Empfänger an. Pro gewähltem Zeitpunkt erhält das Modell nach Bestätigung ein JPEG mit höchstens 768 Pixeln pro Seite und die Frage. Es erhält weder Ton noch die vollständige Videodatei. Einzelbilder geben keine verlässliche Auskunft über Abläufe zwischen zwei Zeitpunkten.

Ein neuer Eintrag am gleichen Zeitpunkt ersetzt die entsprechende Bildbeschreibung. Andere Bilder und die Sprachmarken bleiben erhalten. Insgesamt gelten höchstens 100 Zeitmarken pro Stand. Bei sehr langen oder ungewöhnlich kodierten Dateien kann der lokale Dienst die Aufbereitung ablehnen.

## Rechte, Kosten und Speicherung

- Lesen und Springen erfordern Sichtbarkeit der ursprünglichen Datei. Jede neue Bereichsanfrage des Players prüft Sitzung und Dateirechte erneut.
- Auswertungen erfordern den aktuellen Stand, Nutzungs- und Bearbeitungsrechte sowie das Office-Funktionsrecht. Für Sprache ist ein freigegebener STT-Dienst erforderlich. Für Einzelbilder muss ein erlaubtes Chat-Completions-Modell mit manuell bestätigtem oder getestetem Bildverständnis verfügbar sein.
- Lokale Vorgaben der Datei und ihres Projekts sowie des ausgewählten Chats oder Projekts gelten auch für die Dienstwahl. Ein Gateway mit externer Weiterleitung gilt als extern.
- Die fünf Minuten gültige Einmalfreigabe bindet Sitzung, Datei, Version, bestehende Zeitmarken, Einstellungen, Ziel und die Prüfsummen aller aufbereiteten Ausschnitte. Der Server prüft die Auswahl vor jeder Übertragung, bei laufendem Abruf und vor dem Speichern. Es gibt keinen automatischen Wiederholungsversuch.
- Die Dienstkosten pro Tonabschnitt stammen aus dem hinterlegten Preis pro Aufruf. Bei Bildern schätzt der Server Kontext- und Ausgabekosten anhand der Modellpreise. Ohne Preisangabe zeigt die Prüfung den unbekannten Preis an. Ein hartes Kostenlimit blockiert dann die Übertragung. Vorab wird die Gesamtsumme geprüft. Während jeder Anfrage reserviert der Server das Kontingent für diesen Aufruf.
- Bei Abbruch oder Fehler speichert der Server keine Teilergebnisse. Bereits versandte Ausschnitte können abgerechnet werden. Beim Schließen der Ansicht bricht der Client die Anforderung ab. Eine bereits laufende lokale Konvertierung kann noch bis zum Zeitlimit weiterlaufen.
- Ergebnisse stehen als Zeitmarken an der geprüften Dateiversion allen berechtigten Lesern zur Verfügung. Originalbytes und Versionsnummer bleiben unverändert. Die Zeitmarken haben keine eigene Versionshistorie. Vorhandene Suchindizes dieses Dateistands werden beim Speichern entfernt. Die lokale Suche kann sie aus den aktuellen Inhalten wieder aufbauen. Semantische Indizes lassen sich über die [Wissenssammlung](KNOWLEDGE.md) nach erneuter Freigabe erstellen.

## Betrieb und Grenzen

Die reguläre Uploadgrenze beträgt 32 MiB. Tonspuren können bis zu zehn Minuten lang sein. Der Anwendungsserver kann Mono-WAV mit 16 Bit PCM und 8 bis 96 kHz direkt prüfen und aufteilen. Für andere Formate, Mehrkanalton und Standbilder ist der netzlose Office-Container mit FFmpeg erforderlich. Er arbeitet mit einer festen Formatauswahl und verarbeitet nur lokale temporäre Dateien. Die Anwendung übergibt die Originalbytes über den Unix-Socket des Konvertierungsdiensts. Für MP4 sind externe Datenreferenzen und absolute Verweispfade deaktiviert. FFmpeg erhält keine vom Browser gelieferten Dateipfade oder beliebigen Optionen.

Der Worker begrenzt je Konvertierung die CPU-Zeit auf 25 Sekunden, die Laufzeit auf 30 Sekunden, den Adressraum auf 1280 MiB und den temporären Ausgabestrom auf 22 MiB. Der Decoder liefert Mono-PCM mit 16 kHz oder ein JPEG. Für die Erkennung überlanger Tonspuren wird höchstens eine zusätzliche Sekunde dekodiert. Die Anwendung lässt pro Prozess höchstens zwei gleichzeitige Medienaufträge zu. Der ausgehende Netzwerkzugriff bleibt je Zielhost serialisiert.

## Reproduzierbare lokale Prüfung

~~~powershell
uv run python -m pytest -q tests/test_av.py
npx.cmd vite build --outDir .local/research-ui/dist
npx.cmd playwright test --config tests/test_research_ui.config.ts test_av_ui.spec.ts
~~~

Die Tests verwenden eine temporäre Datenbank, stumme PCM-Wellenformen und synthetische blaue Testbilder. Bei installiertem FFmpeg prüfen sie zusätzlich MP4 und WebM. Die HTTP-Gegenstelle ist ausschließlich über die Loopback-Adresse erreichbar. Das Browserprofil testet bei 360 und 1440 Pixeln Breite den Sprung zur zweiten Tonmarke bei 30 Sekunden, die Auswahl eines Videobilds bei Sekunde 1, die Versandprüfung und den Untertitelexport. Die Gegenstelle liefert kontrollierte Antworten. Damit lässt sich die fachliche Qualität eines realen Sprach- oder Bildmodells nicht beurteilen.
