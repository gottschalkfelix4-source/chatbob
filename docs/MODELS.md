# Modellkatalog und Grenzen

**Modellliste prüfen** fragt die konfigurierte Katalogroute einmal ab. Dieser Schritt prüft die Anmeldung am Katalog und übernimmt gemeldete Eigenschaften der bereits eingerichteten Modelle. Eine Chatantwort, Bilderkennung oder Werkzeugausführung wird dabei nicht getestet. Eine gesonderte Modellprüfung kann Kosten auslösen.

## Denkaufwand

Im Eingabefeld auf den Modellnamen klicken und den Regler verschieben. Ein Klick auf den Namen direkt über dem Regler öffnet die Modellliste. Der runde Pfeil entfernt die Auswahl und stellt die Vorgabe wieder her. Ein Modellwechsel oder ein Vergleich verwirft die Auswahl. Der Regler schaltet weder Websuche noch Recherche ein.

Ausdrückliche Angaben aus dem Modellkatalog und Sperren haben Vorrang. Fehlen die Stufen am Chat-Completions-Endpunkt von AI Router, berücksichtigt Chatbob die [Dokumentation des Anbieters](https://airouter.ch/docs.html) für die exakte Modell-ID. Bestehende Installationen brauchen dafür keine neue Modellabfrage. Gleichwertige Stufen sind zusammengefasst.

| Modell | Positionen am Regler | Anbietervorgabe |
|---|---|---|
| Qwen3.8 | Aus, Gering, Mittel, Sehr hoch | Mittel |
| Qwen4-35B-A3B | Aus, Gering, Hoch, Sehr hoch | Hoch |
| DeepSeek-V4.1-Flash | Aus, Gering, Hoch, Maximal | Hoch |
| Muse-Glimmer-1.5-30B | Gering, Mittel, Hoch, Sehr hoch | Mittel |

Die Auswahl wird als `reasoning_effort` übermittelt. Ohne explizite Auswahl oder wirksame Profilvorgabe bleibt der Parameter ungesetzt. Bei anderen Zieladressen gelten deren eigene Modellprofile. Die dokumentierten Angaben erscheinen im Katalog mit der Herkunft `airouter-docs`.

## Übernahme

Der Server verknüpft Meldungen ausschließlich über die Verbindungs-ID und die exakte Anbieter-ID. Groß- und Kleinschreibung bleiben erhalten. Modellnamen, Aliase und Beschreibungstexte liefern keine Hinweise auf Fähigkeiten. Der Katalog darf höchstens 2.000 Einträge enthalten.

- Das Modellprofil unterscheidet gemeldete, getestete und manuell gesetzte Fähigkeiten. Eine ausdrückliche Verneinung des Anbieters bleibt als solche nachvollziehbar. Ohne Nachweis oder eigene Korrektur erscheint **Unbekannt**. Das Frontend kann keine getesteten oder gemeldeten Eigenschaften in ein Profil schreiben.
- Manuelle Grenzwerte und Korrekturen bleiben beim Aktualisieren erhalten. Eine erneute Abfrage mit unveränderten Angaben aktualisiert den Zeitstempel ohne neue Modellrevision.
- Ein Wechsel von Ziel, Schlüssel oder relevanten Verbindungsmerkmalen verwirft veraltete Katalogdaten und Tests. Bereits bestätigte Datenfreigaben gelten nur für die bestätigten Revisionen.
- Ein Katalogabruf kann auf zentralen Verbindungen mit aktivierter automatischer Dienstzuordnung fehlende Dienste einrichten. Dafür muss der Anbieter genau eine passende Modell-ID für Transkription, Sprachausgabe, Embeddings oder Neusortierung nennen und diese ID muss zugelassen sein. Deaktivierte Modelle und bereits besetzte Dienste bleiben unangetastet. Persönliche Verbindungen werden dafür nie verwendet.
- Ein neu zugeordneter Dienst hat zunächst keinen hinterlegten Preis. Bei hartem Kostenlimit ist ein Preis erforderlich. Stimme und Sprache vor der Nutzung prüfen.

### Wenn sich eine Meldung ändert

| Ergebnis der Listenprüfung | Folge für dieses Modell |
|---|---|
| Gleiche exakte ID in mehreren Zeilen | Für jede Tokenart gilt der kleinste gültige Wert. Widersprüchliche Diensttypen werden von der automatischen Übernahme ausgeschlossen. Bei unvereinbaren Ausgabefeldern bleibt der Versand gesperrt. |
| Neue Meldung ohne früher bekannte Grenze | **Frühere Meldung** kennzeichnet den weiter wirksamen Wert samt Zeitpunkt. Dasselbe Schutzprinzip gilt für explizite Ausschlüsse. Ein neuer bestätigter Wert derselben Art ersetzt den bisherigen. |
| ID fehlt in der letzten Liste | Das eingerichtete Profil behält seine Angaben. Der Modellwähler weist darauf hin. Eine manuelle ID kann auch ohne erfolgreiche Listenroute funktionieren. |
| Anderer Schlüssel, andere Zielroute oder geänderte Modellzulassung | Die Anwendung verwirft die bisherigen Anbietermeldungen, zurückbehaltene Beschränkungen aus Meldungen und Testnachweise. Eigene Profil- und Laufzeitgrenzen bleiben bestehen. Die neue Verbindung vor dem Einsatz prüfen. |
| Langsame Antwort nach einer neueren Katalogänderung | Die ältere Antwort darf die neuere Liste nicht überschreiben. Beim Hinweis auf eine geänderte Liste die aktuelle Anzeige neu öffnen. |

Unter **Modell bearbeiten → Fähigkeiten und Parameter** zeigt **Automatisch** den aktuellen Nachweis. Die Auswahl **Manuell aktiviert** oder **Nicht unterstützt** erfordert eine Begründung. Trage dort keine Zugangsdaten ein. Die normale Modellauswahl anderer Konten enthält diese Notizen nicht. Eine erfolgreiche Antwortprobe kann die automatische Einschätzung ergänzen, ohne die eigene Entscheidung zu überschreiben. Mit **Automatisch** gilt die aktuelle Einschätzung wieder. Eine erfolgreiche Listenprüfung ersetzt keine Antwortprobe.

## Eingabe, Ausgabe und Kontext

**Ergänzende Herstellerangaben.** Für die vier dokumentierten Chat-IDs an der öffentlichen AI-Router-Route ergänzt Chatbob fehlende Informationen aus der [Modellübersicht](https://airouter.ch/docs.html). Die Verwaltung kennzeichnet sie mit **Dokumentiert · AI Router**. Der Status unterscheidet sich von **Getestet** und **Gemeldet**. Manuelle Korrekturen, abweichende Routen und explizite Gegenangaben haben Vorrang. Ein ausgewähltes Foto kann bei dokumentierter Bildeingabe direkt mit der Nachricht übermittelt werden. Separate OCR-Dienste und Videoanalysen behalten ihre eigenen Freigabeanforderungen.

**Eingabe** begrenzt die übermittelten Daten. **Ausgabe** begrenzt die maximal anforderbare Antwort. **Kontext** bezeichnet eine gemeinsame Obergrenze für Eingabe und Antwort, sofern der Anbieter sie ausdrücklich meldet. Bei getrennten Grenzen bleibt das gemeldete Kontextfenster unbekannt. Die Anwendung verwaltet für die interne Budgetrechnung zusätzlich eine technische Obergrenze. Jede Einzelgrenze wird separat geprüft.

Ohne eigene Vorgabe verwendet Chatbob das kleinste wirksame Ausgabelimit von Profil, Anbieter und Laufzeit. Es begrenzt die Ausgabe zusätzlich auf den freien Kontext nach Eingabe und reserviertem Platz für Bilder oder Webquellen. Kontingente und Kostenobergrenzen bleiben bindend. Beim Modellvergleich teilen sich die Antworten das noch verfügbare Budget. Nur der tatsächliche Verbrauch wird abgerechnet, sofern der Dienst ihn meldet. Bei fehlender Messung ist die Anzeige eine Schätzung.

Die Felder **Laufzeitkontext**, **Laufzeit · Eingabe** und **Laufzeit · Ausgabe** setzen zusätzliche Obergrenzen pro Auftrag. Sie sind eingetragene Werte für die jeweilige Installation. Chatbob misst die aktuelle Speicherauslastung eines fremden Modellservers damit nicht. **Auf automatisch** entfernt eine einzelne manuelle Profilgrenze. **Anbieterwerte übernehmen** setzt alle drei Profilgrenzen zurück. Zum Aufheben einer Laufzeitgrenze das betreffende Feld leeren und speichern.

Bei 1.048.576 Tokens gemeinsamem Kontext und 65.536 Tokens maximaler Ausgabe bleiben nach einer kalkulierten Eingabe einschließlich aller Reservierungen von 1.000.000 Tokens höchstens 48.576 Tokens für die Antwort. Ein kürzerer Verlauf kann die vollen 65.536 zulassen. Ein ausdrücklich zu hoher Wunsch wird vor dem Versand mit der maßgeblichen Grenze abgelehnt. Im Entwurf kann **Antwortlänge automatisch wählen** die feste Länge entfernen. Andere Parameter und die Privatsphärenwahl bleiben erhalten.

Bis 0.1.1 konnte ein alter Startwert von 1.024 oder 2.048 Tokens im importierten Profil verbleiben. Seit 0.1.2 wird die wirksame Grenze beim Lesen berechnet. Eine erneute Einrichtung der Verbindung ist dafür nicht erforderlich. Ein absichtlich gesetztes Limit bleibt erhalten. Wenn das für einen einzelnen Auftrag angeforderte Limit den freien Kontext oder das zulässige Budget überschreitet, zeigt die Planung den Grund vor dem Senden.

Die vier oben aufgelisteten Chatmodelle am offiziellen [AI-Router-Endpunkt](https://airouter.ch/docs.html) verwenden ergänzend das dokumentierte gemeinsame Kontextfenster, wenn der Katalog nur Eingabe und Ausgabe getrennt angibt. Ein ausdrücklich gemeldetes Kontextfenster geht vor. Die maximal mögliche Ausgabe ist keine Zusage für die Länge einer Antwort. Bei Denkmodellen kann sie auch unsichtbare Denktokens enthalten.

Wenn der Anbieter das Ende wegen eines Limits meldet, bleibt der empfangene Text stehen. **Weiterschreiben** löst genau eine neue Anfrage für diesen Zweig aus. Die Schaltfläche verwendet das ausgewählte Modell und sendet keinen parallel geschriebenen Entwurf. Bei ausgeschöpftem Kontext oder Kontingent helfen ein kürzerer Verlauf, ein anderes freigegebenes Modell oder das nächste Budgetfenster. Eine längere Antwort kann außerdem an der Gesamtzeit der Verbindung scheitern. Die Fehlermeldung unterscheidet Verbindungsaufbau, Lesepause und Gesamtlaufzeit.

Parameter mit administrativen Standardwerten lassen sich innerhalb der erlaubten Optionen pro Gruppe, Konto und Auftrag festlegen. Wenn das Modell einzelne Stufen für den Denkaufwand meldet, sind diese auch ohne Profilvorgabe pro Auftrag auswählbar. Ohne Auswahl und ohne Profilvorgabe bleibt der Parameter ungesetzt. Die Bezeichnung eines Modells allein aktiviert keinen Regler.

### Welches Feld geht an den Dienst?

Die Planung verwendet intern `max_tokens`. Das Protokoll übersetzt den Wert genau einmal für das jeweilige Modell. Bei **Chat Completions** kann die automatische Auswahl ein ausdrücklich gemeldetes `max_completion_tokens` berücksichtigen. Sind beide Felder zulässig oder fehlen entsprechende Angaben, ist `max_tokens` die Vorgabe. Ein bloßer Zahlenwert unter `max_completion_tokens` beschreibt eine Grenze und belegt für sich kein unterstütztes Anfragefeld.

Bei einem bekannten abweichenden Dienst lässt sich unter **Grenzen anpassen → Ausgabefeld** das passende Feld pro Modell festlegen. Ein ausdrücklicher Widerspruch des Dienstes sperrt den Versand. Dann die Einstellung oder den Katalog prüfen. Es gibt keinen zweiten Versuch mit einem anderen Feld. **Responses** verwendet `max_output_tokens`, **Ollama** `options.num_predict`, **Anthropic** `max_tokens` und **Google** `generationConfig.maxOutputTokens`.

Eine ausdrücklich leere Liste unterstützter Parameter sperrt optionale Parameter. Einzelne positive Merkmale wie `supports_seed` ändern die Freigabe anderer Parameter nicht. Gesperrte gespeicherte Werte bleiben im Profil sichtbar und werden ausgelassen. Eine ausdrückliche, unzulässige Chatvorgabe führt zu einer Korrekturaufforderung. Eine spätere passende Anbietermeldung kann die gespeicherten Werte wieder aktivieren.

## Gespeicherten Katalog lokal einlesen

Der lokale Import ist ausschließlich für eine bestehende zentrale Chat-Completions-Verbindung zur Basis-URL [https://api.airouter.ch/v1](https://api.airouter.ch/v1) vorgesehen. Die Installation muss bereits eingerichtet sein. Das Kommando läuft in der Umgebung des Anwendungsdienstes mit dessen Datenverzeichnis und Tresorkonfiguration. Es erfordert keine Anmeldung beim Anbieter und führt keine Installation oder Datenbankmigration aus.

~~~powershell
Get-Content -LiteralPath .\katalog.json -Raw -Encoding utf8 | uv run --offline --no-sync python -m server.bootstrap --import-airouter
~~~

Akzeptiert wird die unveränderte JSON-Liste oder ein Objekt mit dem Feld **data** oder **models**. Bei mehreren passenden Verbindungen die gewünschte interne Verbindungs-ID als zusätzliches Argument angeben. Die Größenobergrenze beträgt 12 MiB. Ein falsches Ziel, ungültige oder doppelte Modell-IDs führen zum Abbruch. Die Datei darf keine Zugangsdaten enthalten.

Für das eingeschränkte Startprofil legt der Import zusätzlich fehlende, ausdrücklich als Chatmodelle ausgewiesene Einträge mit Nutzungsrecht für das erste Administratorkonto an. Voraussetzung ist, dass diese Verbindung weiterhin ausschließlich dem Eigentümer zugewiesen ist. Bestehende Modelle werden weder erneut angelegt noch aktiviert. Kontofreigaben werden nicht ersetzt. Andere Verbindungen bleiben unverändert.

Die Ausgabe nennt die Verbindungs-ID, Anzahl der zugelassenen Katalogeinträge, IDs neu angelegter und aktualisierter Modelle sowie ergänzte Dienste. Die Übernahme erfolgt in einer einzigen Datenbanktransaktion. Ein erneut eingelesener identischer Katalog erzeugt keine Duplikate.

## Lokale Prüfung

~~~powershell
uv run --offline --frozen python -B -m pytest -q tests/test_model_info.py tests/test_model_catalog.py tests/test_model_evidence.py tests/test_output_budget.py
~~~

Die [ergänzenden Gegenproben](../tests/test_model_evidence.py) kontrollieren den tatsächlich erzeugten Request-Body bei 65.536 Tokens für Einzelantwort und Streaming, geänderte Laufzeitgrenzen, Zurücksetzen, Übernahme von Meldungen und getrennte Freigaben. Der Einzelbildfall erzeugt bei vorhandenem FFmpeg ein synthetisches Video. Die Prüfungen nutzen kontrollierte JSON-Antworten und temporäre Datenbanken. Sie decken getrennte Tokenlimits, Fähigkeiten und Aufwandstufen, Freigaben, doppelte IDs, deaktivierte Modelle, den lokalen Import, Einwilligung in die automatische Dienstzuordnung und einen Verbindungswechsel während der Prüfung ab.
