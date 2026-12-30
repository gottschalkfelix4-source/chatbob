# Arbeiten mit Chatbob

## Erster Start und Anbieter

1. Starte die [Docker-Installation](../README.md#start-mit-docker-compose) oder die [Unraid-Installation](UNRAID.md). Verwende den einmaligen Code aus der lokalen Konsole für dein erstes Administratorkonto. Wähle im Zweifel die geschlossene Registrierung.
2. Unter **Verwaltung → Verbindungen** eine Verbindung hinzufügen. Für einen OpenAI-kompatiblen Chatdienst das Profil **Chat Completions** wählen. Trage Name, Basisadresse einschließlich eines eventuell erforderlichen Pfades und den Schlüssel ein. Das angezeigte Ziel vor dem Speichern prüfen. Die Adresse darf kein Kennwort und keine Abfrageparameter enthalten.
3. Das Speichern einer neuen Verbindung ruft den Modellkatalog ab. Chatbob übernimmt ausdrücklich als Chatmodelle gemeldete Einträge. Fehlt die Listenroute, bleibt die manuelle Eingabe der exakten Modell-ID möglich. Die Listenprüfung aktualisiert vorhandene Profile. Manuelle Grenzen bleiben wirksam. Wenn der Katalog getrennte Eingabe- und Ausgabegrenzen meldet, sind diese getrennt zu lesen. Das tatsächliche Antwortbudget kann kleiner sein.
4. Über **Test** eine neutrale Frage, Streaming oder Abbruch prüfen. Diese Proben können Kosten verursachen. Wähle anschließend im Eingabefeld das gewünschte Modell und stelle eine erste Frage. Der Dienst erhält bei normalen externen Chats die Frage und den verwendbaren Verlauf. Ein Wechsel des Ziels oder zusätzlicher Kontext kann eine Rückfrage direkt an der Eingabe auslösen.
5. Lege unter **Verwaltung → Gruppen** eine Gruppe mit den benötigten Rechten an. Wähle beim Bearbeiten des Modells diese Gruppe aus. Prüfe auch die Verbindungsfreigabe. Ein persönlicher Schlüssel bleibt an sein Konto gebunden. Ein allgemeines Chat-Recht allein macht ein gesperrtes Modell nicht nutzbar. Neue Konten, Sitzungen und Wiederherstellung sind im [Kontenhandbuch](ACCOUNTS.md) beschrieben.

In der [Windows-Vorschau](../README.md#getrennte-vorschau-unter-windows) kannst du für die Schritte 2 bis 4 auch [das lokale Textmodell](LOKALES-MODELL.md) verwenden. Starte die Vorschau dazu mit `-MitTextmodell` und wähle in den Verbindungen **Lokales Textmodell**. Die Vorlage beschränkt die Nutzung zunächst auf dein Konto.

Für Text und Sprache auf demselben Rechner kannst du die Vorschau direkt mit `.\Vorschau-Chatbob.ps1 -MitTextmodell -MitWhisper` starten. Der erste Aufbau lädt die benötigten Modelle herunter. Wähle in **Verwaltung → Verbindungen** nacheinander **Lokales Textmodell** und [**Lokale Sprache mit Whisper**](VOICE.md#whisper-als-zweite-lokale-erkennung). Prüfe jeweils Ziel und Freigabe. Unter **Einstellungen → Sprache** kannst du **Deutsch** wählen und den **Sprachtext vor dem Senden prüfen** lassen.

### Excel ohne Modell ausprobieren

Nach Schritt 1 kannst du mit der [synthetischen Kostenplanung](../tests/fixtures/Kosten.xlsx) arbeiten. Die Datei liegt im Projekt unter `tests/fixtures/Kosten.xlsx`. Für diesen Ablauf brauchst du keinen Modellschlüssel.

1. Öffne **Bibliothek → Dateien hochladen** und wähle **Kosten.xlsx**. Öffne die Datei in der Liste. Die Summe in D5 beträgt 3.300 €.
2. Klicke auf C3, trage in der Formelzeile **165** ein und drücke die Eingabetaste. D3 steigt auf 660 € und D5 auf 3.360 €. Klicke auf **Speichern → Version speichern**.
3. Lade die Seite neu und öffne die Datei erneut. Bei der ersten Bearbeitung steht im Kopf **v2**. Wähle D5 und dann **Zellbezüge anzeigen → Rechenweg anzeigen → Mit v1 vergleichen**. Öffne die Eingaben von **Planung!D3**. Vier Einheiten kosten je 15 € mehr, zusammen also 60 €.
4. Über **Herunterladen → Kosten.xlsx** erhältst du v2. Du kannst nun [D5 überwachen](TASKS.md#eine-markierung-überwachen) oder mit einem Textmodell den [Ablauf im Sprachchat](WORKDAY.md) in einer frischen Kopie ausprobieren.

### Sprache und Dokumentensuche

Bei der [getrennten Windows-Vorschau](../README.md#getrennte-vorschau-unter-windows) läuft der lokale Sprachdienst bereits. Öffne **Verwaltung → Verbindungen → Lokale Sprache**, prüfe das interne Ziel und bestätige **Speichern und prüfen**. In der gespeicherten Verbindung testet **Sprachdienste prüfen** Ausgabe und Erkennung mit einem [festen Beispielsatz](VOICE.md#sprachdienste-verbinden-und-prüfen). Für eine Unterhaltung brauchst du zusätzlich ein freigegebenes Textmodell.

Bei einer zentralen Verbindung können eindeutig gemeldete Dienste für Erkennung, Ausgabe, Embeddings und Sortierung freie Dienstplätze belegen. Bereits gesetzte Ziele behalten Vorrang. Prüfe in der Verwaltung die Zuordnung und gegebenenfalls die Stimmen-ID. Die [Sprachhilfe](VOICE.md) erklärt die Gerätewahl und das zusätzliche CPU-Profil. Der Zugriff auf ein Mikrofon über eine LAN-Adresse erfordert im Browser in der Regel [HTTPS](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia). Lokales Loopback funktioniert auch ohne TLS.

Für einen lokalen Erststart mit einem eigenen AI-Router-Konto ist vor der Kontoeinrichtung optional `docker compose exec app python -m server.bootstrap --airouter` verfügbar. Das Terminal fragt verdeckt nach dem Schlüssel. Die verschlüsselte Vorgabe wird nur vom ersten Administratorkonto übernommen und verfällt ungenutzt nach 90 Tagen. Der Befehl erzeugt keinen Netzaufruf. Für andere Anbieter genügt die Weboberfläche.

## Tägliche Nutzung

**Browser.** Unter **Entdecken → Browser** kannst du freigegebene Quellen lesen und Belege vergleichen. Die Option **Interaktiv** öffnet bei aktiviertem Browserdienst die gewählte Seite in einem eigenen, leeren Profil. Nutze dafür einen vertrauenswürdigen Server, eine freigegebene Website und HTTPS oder einen lokalen Zugang. Vor der ersten Anmeldung [Übertragung und Grenzen](BROWSER.md) prüfen.

**Anhänge.** Mit **+** eine oder mehrere Dateien hinzufügen, ins Fenster ziehen oder aus der Zwischenablage einfügen. Die Dateien bleiben im Chat und lassen sich einzeln anklicken. Ein einziger bearbeitbarer Upload kann schon mit der ersten Frage einen Änderungsvorschlag bekommen. Rechts öffnet sich dann der [Entwurf mit Vergleich](DOCUMENT-CHECKS.md). Die Änderungen kannst du einzeln prüfen oder verwerfen.

**Denkaufwand.** Bei einem Modell mit mehreren Stufen öffnet der Modellname den Schieberegler. Ziehen, eine Stufe antippen oder die Pfeiltasten verwenden. Der runde Pfeil setzt den Wert zurück. Der Modellname über dem Regler öffnet die Modellliste. Die aktuelle Aktivität erscheint über der Antwort. Ein Klick zeigt die einzelnen Phasen und ihre Zeiten. In den Systemeinstellungen des Geräts kannst du Bewegungen reduzieren.

**Längere Antworten.** Das Ausgabelimit unter **+ → Modellparameter** kann normalerweise leer bleiben. Chatbob berücksichtigt Modell, freien Kontext und Kontingent. Am Modellnamen lässt sich der Denkaufwand bei unterstützten Modellen direkt verstellen. Falls der Anbieter eine Antwort wegen eines Limits abschneidet, setzt ein Klick auf **Weiterschreiben** den gewählten Zweig fort. Bei fehlendem sichtbarem Text zuerst den Denkaufwand reduzieren oder eine selbst gesetzte Ausgabegrenze entfernen. Beim Wiederverbinden nach einem Netzfehler lädt die App den laufenden Auftrag erneut, ohne die Frage nochmals zu senden.

**Schnell zu einer Stelle.** In langen Antworten mit mindestens zwei Überschriften öffnet **Abschnitte** die Sprungliste. Bei Belegen öffnet die Quelle die passende Seite oder Tabellenzelle der verwendeten Version. Bei wenig Bildschirmhöhe zeigt das Schalter-Symbol neben der Zelladresse die Tabellenwerkzeuge.

- **Fragen.** Enter sendet, Umschalt+Enter erzeugt eine neue Zeile. Die Taste mit dem Quadrat stoppt die Antwort. Beim Hochscrollen bleibt deine Leseposition erhalten. Frühere Fragen lassen sich bearbeiten. Das erzeugt einen alternativen Zweig.
- **Modell wechseln.** Den Namen rechts im Eingabefeld anklicken. Ein Regler erscheint nur bei unterstützten Aufwandstufen. Über die Modellauswahl gelangst du zu weiteren Profilen, Favoriten und zum Vergleich. Bei mehreren Antworten mit **Hier weiterchatten** einen Zweig wählen.
- **Dateien und Werkzeuge.** Das Plus öffnet ein durchsuchbares Menü. Dateien lassen sich auch direkt auf den Chat ziehen. Bestätige zusätzliche Datenziele erst nach Prüfung. Die globale Suche öffnet sich mit Strg+K, die übrigen Kürzel stehen im Profilmenü.
- **Sprechen.** Die blaue Taste beginnt bei eingerichteter Sprache die Unterhaltung. Das Mikrofon daneben diktiert in die Eingabe. Die Browserfreigabe ist erforderlich. Spracheinstellungen sind im Profil erreichbar.
- **Privat arbeiten.** Im neuen Chat schränkt das Schloss die Verarbeitung auf zulässige lokale Ziele ein. Ein temporärer Chat verbleibt für maximal eine Stunde auf dem Server, sofern du ihn nicht übernimmst. Bereits an externe Dienste übertragene Daten unterliegen deren Regeln. Persönliche Erinnerungen sind im Profil einsehbar, änderbar und löschbar.
- **Quellen verwenden.** Eine Sammlung in der Bibliothek anlegen, Dateien hinzufügen und den [Index prüfen](KNOWLEDGE.md). Vor einer externen Vektorisierung Ziel und Umfang kontrollieren. Bei veralteten Versionen den Index aktualisieren.

## Dokumente

### Excel-Beispiel

1. Lade [Kosten.xlsx](../tests/fixtures/Kosten.xlsx) hoch. Alternativ ein neues Excel-Dokument mit den Beispieldaten erstellen. Öffne das Blatt **Planung**. Die Summe in D5 beträgt 3.300 Euro.
2. Wähle C3, klicke **Mit KI bearbeiten** und schreibe „Ändere ausschließlich den Einzelpreis in Planung!C3 von 150 auf 165.“ Eine vorgeschlagene Änderung ist ein Entwurf. Die Vorschau zeigt 3.360 Euro. Verwerfen lässt das Original unverändert.
3. Prüfe Änderung, Formeln und Bericht. Bestätige die neue Version und frage im Chat „Warum genau 60 Euro mehr?“. Bei vier Einheiten steigt der Betrag um viermal 15 Euro.
4. Ändere die Stückzahl in B3 von vier auf fünf und speichere. Die Summe ist nun 3.525 Euro. Lade die XLSX herunter und kontrolliere beide Blätter. Über die Versionen kannst du eine ältere Fassung wiederherstellen. Bei einem Konflikt beide Fassungen behalten und die Änderungen als Kopie sichern.

5. Wähle **Bericht!B1 → Rechenweg anzeigen**. Folge den Bezügen bis zum Einzelpreis. Bei einem Versionsvergleich siehst du die früheren und aktuellen Werte.
6. Markiere **Planung!D5** und wähle **Aktionen zur Auswahl → Auswahl überwachen**. Stelle deinen Zeitplan ein. Wenn du nur bei einem geänderten Ergebnis einen Hinweis möchtest, aktiviere die entsprechende Option. Prüfe Zeit, Ziel und Zustellung vor dem Speichern.

Du kannst das Beispiel auch [per Sprachchat](VOICE.md#eine-zelle-per-sprache-ändern) ausprobieren. Prüfe Zahlen mit **Einstellungen → Sprache → Sprachtext vor dem Senden prüfen**. Für eine eigene Schwellenregel findest du [hier die Schritte](DOCUMENT-CHECKS.md#excel-regel-für-einen-schwellenwert).

### Grenzen

| Format | Bearbeitung und Kontrolle |
| --- | --- |
| DOCX | Strukturierte Absätze und Tabellen, einzelne Formatierungen und gezielte Textänderungen. Die Druckansicht benötigt den Office-Dienst. |
| XLSX | Zellbereiche, Formeln des unterstützten Teilumfangs, Blätter und Diagramme. Fremde oder komplexe Formeln im Zielprogramm nachrechnen. [openpyxl berechnet Formeln nicht selbst](https://openpyxl.readthedocs.io/en/stable/simple_formulae.html) und [kann Formen verlieren](https://openpyxl.readthedocs.io/en/stable/tutorial.html). |
| PPTX | Folien, editierbare Textobjekte, Reihenfolge und Notizen. Animationen, Spezialformen und ungewöhnliche Schriftarten am Original prüfen. |
| PDF und Bilder | Seitenansicht, lokale OCR für Deutsch und Englisch, Markierungen und Kommentare bei PDF. Erkannten Text vor Gebrauch prüfen. Das optionale OCR-Modell erhält nur die ausgewählte Bildseite. |
| CSV und TSV | Import mit Vorschau, Kodierung und Feldtypen. Beim Export die Behandlung von Formeleingaben beachten. |
| Ältere Office- und OpenDocument-Dateien | Import als separate Kopie über den netzlosen Office-Dienst, Original bleibt erhalten. |

Der Dateifilter akzeptiert bis zu 32 MiB pro Original. Gruppenlimits können kleiner sein. Für Office-Pakete gelten höchstens 1.800 Einträge und insgesamt 110 MiB entpackter Inhalt. Aktive, beschädigte und verschlüsselte Dokumente werden zurückgewiesen oder eingeschränkt. Geschützte Dateien lokal entsperren. Komplexe Bearbeitungen immer im vorgesehenen Zielprogramm prüfen. Die Anwendung deckt einen Teil der Formatfunktionen ab.
