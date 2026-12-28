# Chatbob · Arbeitsstand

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
