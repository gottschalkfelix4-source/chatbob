# Chatbob · Arbeitsstand

## 0.1.2

- Alte Startwerte von 1.024 und 2.048 Tokens begrenzen Antworten nach einem Modellimport nicht mehr. Bestehende Konten nutzen die effektiven Obergrenzen ohne erneute Einrichtung. Beim neutralen Einzeltest mit Muse endete die Antwort regulär mit allen 125 Zeilen und der Schlussmarke nach 2.184 Ausgabetokens.
- Nach einem echten Ausgabeabbruch lässt sich eine Antwort gezielt fortsetzen. Die bisherige Antwort bleibt lesbar und ein ungesendeter Entwurf erhalten.
- Während eines laufenden Auftrags überträgt die Weboberfläche Textzuwächse. Beim Wiederverbinden und nach Abschluss erhält sie den aktuellen Gesamtstand. Längere Antworten bieten Sprungmarken zu den gerenderten Überschriften.
- Die Entwurfsspeicherung unterscheidet den versendeten Entwurf von der unmittelbar folgenden Eingabe in einem neuen Chat.
- [Dokumente](docs/DOCUMENT-CHECKS.md) erhalten Sprünge zu versionierten Blatt- und Zellquellen sowie Texterkennung für einzelne oder mehrere PDF-Seiten. Bei 200 % Browserzoom bleiben die Tabellenwerkzeuge erreichbar.
- [Persönliches Gedächtnis](docs/MEMORY-CHECKS.md) kann pausiert und auf lokale Verwendung begrenzt werden. Beim [Abmelden](docs/VOICE-CHECKS.md) schließt die App laufende Wiedergaben und sitzungsgebundene Benachrichtigungen.
- Die Datenbank wechselt auf Schema 2. Vor dem Update einen getrennten Rückfallstand sichern. [Getesteter Rückweg](docs/UPGRADE-CHECKS.md) · [Unraid-Update](docs/UNRAID.md#installation-und-aktualisierung-verstehen).

## 0.1.1

Der Denkaufwand lässt sich direkt am Modellnamen ändern und zurücksetzen. Die vier dokumentierten Chatmodelle von AI Router erhalten ihre jeweiligen Stufen auch bei einem bereits gespeicherten Katalog ohne Stufenangaben. [Details und Grenzen](docs/MODELS.md#denkaufwand).

## 0.1.0

Vorschau für Einzelserver. [Installation](README.md), [Tests T01–T28](docs/ABNAHME.md), [Betrieb](docs/OPERATIONS.md) und [Sicherheitsstand](SECURITY.md).

- Konten, Gruppen und Freigaben, Streaming, Verlauf, Modellkatalog und Auftragsgrenzen sind umgesetzt.
- Dokumententwürfe, versionierte Originaldateien und Wissenssammlungen wurden mit synthetischen Beispielen getestet.
- Direkter Sprachstart und das Unterbrechen sind mit künstlichen Tonsignalen geprüft. Die echten Hardware- und iOS-Tests bleiben offen.
- KI-Integrationstests für Chat, Office, Sprache und Suche erfolgten mit einem externen OpenAI-kompatiblen Anbieter. Für dessen fünf getrennten Tests wurde jeweils eine Anfrage zugelassen.
- Die übrigen Adapter sind auf die in den Fachseiten genannten Testgegenstellen beschränkt. Keine produktiven Integrationsdaten im Repository.
- Betrieb und Wiederherstellung sind in isolierten Docker-Projekten erprobt. Es wurde keine Installation auf einem produktiven Unraid-Host durchgeführt.
