# Modellkatalog und Grenzen

**Modellliste abrufen** fragt die konfigurierte Katalogroute einmal ab. Dieser Schritt prüft die Anmeldung am Katalog und übernimmt gemeldete Eigenschaften der bereits eingerichteten Modelle. Eine Chatantwort, Bilderkennung oder Werkzeugausführung wird dabei nicht getestet. Eine gesonderte Modellprüfung kann Kosten auslösen.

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

- Das Modellprofil unterscheidet gemeldete, getestete und manuell gesetzte Fähigkeiten. Eine ausdrückliche Verneinung des Anbieters bleibt als solche nachvollziehbar. Fehlende Angaben gelten als unbekannt. Das Frontend kann keine getesteten oder gemeldeten Eigenschaften in ein Profil schreiben.
- Manuelle Grenzwerte und Korrekturen bleiben beim Aktualisieren erhalten. Eine erneute Abfrage mit unveränderten Angaben aktualisiert den Zeitstempel ohne neue Modellrevision.
- Ein Wechsel von Ziel, Schlüssel oder relevanten Verbindungsmerkmalen verwirft veraltete Katalogdaten und Tests. Bereits bestätigte Datenfreigaben gelten nur für die bestätigten Revisionen.
- Ein Katalogabruf kann auf zentralen Verbindungen mit aktivierter automatischer Dienstzuordnung fehlende Dienste einrichten. Dafür muss der Anbieter genau eine passende Modell-ID für Transkription, Sprachausgabe, Embeddings oder Neusortierung nennen und diese ID muss zugelassen sein. Deaktivierte Modelle und bereits besetzte Dienste bleiben unangetastet. Persönliche Verbindungen werden dafür nie verwendet.
- Ein neu zugeordneter Dienst hat zunächst keinen hinterlegten Preis. Bei hartem Kostenlimit ist ein Preis erforderlich. Stimme und Sprache vor der Nutzung prüfen.

## Eingabe, Ausgabe und Kontext

**Eingabe** begrenzt die übermittelten Daten. **Ausgabe** begrenzt die maximal anforderbare Antwort. **Kontext** bezeichnet eine gemeinsame Obergrenze für Eingabe und Antwort, sofern der Anbieter sie ausdrücklich meldet. Bei getrennten Grenzen bleibt das gemeldete Kontextfenster unbekannt. Die Anwendung verwaltet für die interne Budgetrechnung zusätzlich eine technische Obergrenze. Jede Einzelgrenze wird separat geprüft.

Beim Import erhöht eine große Anbietergrenze das Standardbudget einer Antwort nicht automatisch. Ein niedrigerer Anbieterwert oder eine engere Laufzeitgrenze bleibt bindend. Reicht das Budget für Kontext und geplante Ausgabe nicht aus, weist die Planung die Anfrage vor dem Versand zurück.

Parameter mit administrativen Standardwerten lassen sich innerhalb der erlaubten Optionen pro Gruppe, Konto und Auftrag festlegen. Wenn das Modell einzelne Stufen für den Denkaufwand meldet, sind diese auch ohne Profilvorgabe pro Auftrag auswählbar. Ohne Auswahl und ohne Profilvorgabe bleibt der Parameter ungesetzt. Die Bezeichnung eines Modells allein aktiviert keinen Regler.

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
uv run python -m pytest -q tests/test_model_info.py tests/test_model_catalog.py
~~~

Die Prüfungen nutzen kontrollierte JSON-Antworten und temporäre Datenbanken. Sie decken getrennte Tokenlimits, Fähigkeiten und Aufwandstufen, Freigaben, doppelte IDs, deaktivierte Modelle, den lokalen Import, Einwilligung in die automatische Dienstzuordnung und einen Verbindungswechsel während der Prüfung ab.
