# Chatverlauf, Verweise und Modellvergleich

Die Anleitung zu [Antworten, Aktivität und Wiederanbindung](REPLIES.md) erläutert den Live-Status, Quellen und Dateiversionen, Code und Formeln sowie die Browserprüfungen für T07 und T08.

## Antworten vergleichen

1. Im Modellmenü **Alle Modelle & Vergleich** öffnen und zwei bis vier verfügbare Modelle wählen. Vor dem Senden gelten dieselben Ziel- und Kontingentprüfungen wie im Einzelchat. Ein Vergleich erlaubt keinen Schreibauftrag.
2. Die Schaltflächen über den Antworten springen zum jeweiligen Ergebnis. Auf schmalen Geräten lassen sich die Antworten seitlich durchblättern. Laufzeit, Token und Kosten stehen unter jeder abgeschlossenen Antwort. Der Gesamtbetrag fasst nur gleiche Währungen zusammen. **≈** kennzeichnet Schätzwerte. Unbekannte Preise und ausstehende Antworten erscheinen gesondert.
3. **Hier weiterchatten** wählt genau eine Antwort und ihr Modell. Der Verlauf der übrigen Antworten bleibt als alternativer Zweig erhalten. Ein bereits eingegebener Folgeentwurf wird beim Wechsel in einen leeren Zweig übernommen. Ein gespeicherter Entwurf im Zielzweig hat Vorrang.
4. Über **Vergleich erneut öffnen** lässt sich die Entscheidung bis zur nächsten Nachricht ändern. **Erneut erzeugen** erstellt einen eigenen Zweig. Ist das bisherige Modell nicht mehr freigegeben, bietet der Vergleich eine ausdrücklich benannte Alternative an. Das ursprüngliche Ergebnis bleibt nur im Rahmen der geltenden Rechte sichtbar.

Jeder neue Mehrfachlauf hat eine eigene zufällige Kennung. Ältere Unterhaltungen ohne diese Kennung bleiben per Zweignavigation erreichbar. Der Tab merkt sich für gespeicherte Chats die gewählte Antwort und Modell-ID. Beim Abmelden werden diese Einträge entfernt. Temporäre Unterhaltungen nutzen dafür nur den Arbeitsspeicher.

## Bei einer verlorenen Antwort

Der Browser prüft nach einem abgebrochenen Versand zunächst lesend, ob der Server den Auftrag bereits angenommen hat. Bei einem zweiten Verbindungsfehler steht **Zustellung prüfen** bereit. Die Abfrage liefert nur die Kennungen bereits angelegter Aufträge derselben Sitzung nach aktueller Rechteprüfung. Bei einem vorhandenen Auftrag öffnet sich die begonnene Antwort. Die Prüfung startet weder einen neuen Modellaufruf noch eine weitere Dateierstellung. Für gespeicherte Unterhaltungen bleibt die zufällige Anfragenummer für die Prüfung nach einem Neuladen im Tab erhalten. Eine Eingabe muss bei fehlendem Eingang bewusst erneut gesendet werden.

## Verweise mit der Tastatur

- **@** am Wortanfang schlägt Dateien, Wissenssammlungen, Assistenten und prüfbare Werkzeuge vor. In einer leeren Nachricht lässt sich auch ein neuer Projektchat öffnen. Dabei wird der bisherige Verlauf nicht ins Projekt übertragen.
- **/** am Zeilenbeginn einer leeren Nachricht bietet Vorlagen und Befehle für Modus, Modellwahl und Dateien an.
- Nach dem Zeichen den Namen oder einen Teil davon eingeben. Mit den Pfeiltasten auswählen und mit Eingabe übernehmen. Escape schließt die Liste und lässt den Text stehen. Namen allein lösen keine Aktion aus.
- Die interne Suche nutzt Namen und Berechtigungen. Die Liste zeigt je Art bis zu sechs passende Einträge mit Herkunft und Versionsstand. Bei der Auswahl werden Version und Zugriff nochmals geprüft. Werkzeuge öffnen ihre eigene Prüfung. In isolierten Projekten erscheinen weder Werkzeuge noch Assistenten.
- Für Personenverweise im Gruppenchat gilt [Gespräche im Team](TEAM.md).

## Lange Verläufe organisieren

Die Navigation lädt 60 Chats pro Seite, angeheftete zuerst. Projekte werden in Seiten von 250 nachgeladen. **Chats auswählen** erlaubt bis zu 100 eigene gespeicherte Einzelchats. Vor dem Übernehmen zeigt **Organisieren** pro Eintrag den Effekt einer Archivierung, Rückkehr, Anheftung oder Abschnittsänderung. Bei einem zwischenzeitlich geänderten oder unzulässigen Eintrag wird die gesamte Änderung verworfen. Beim Ziehen eines einzelnen Chats auf eine Projektverknüpfung öffnet sich derselbe Prüfungsdialog wie über **Mehr → Verschieben**.

## Reproduzierbare lokale Prüfung

```powershell
uv run --offline --frozen python -m pytest -q tests/test_chat_workspace.py tests/test_comparisons.py tests/test_team.py tests/test_boundaries.py tests/test_chat.py tests/test_realtime.py
node_modules/.bin/vitest.cmd run web/comparisonModel.test.ts web/referenceToken.test.ts
node_modules/.bin/playwright.cmd test --config tests/conversations/config.ts
```

Die Browserprüfung verwendet eine temporäre Datenbank, eine isolierte Anwendung auf den Loopback-Ports 18460 und 18461 und simulierte Text- und Sprachantworten. Es werden keine echten Konten, Modelle oder Mikrofone verwendet. Die API-Prüfung umfasst unter anderem die einmalige Freigabe eines schreibenden Werkzeugs beim Vergleich und echte Rechteänderungen an Testkonten. Die UI-Prüfung deckt mobile Browsergrößen, Tastatur, Axe-Stichproben, Konfiguration mit 513 Chats und 311 Projekten sowie unterbrochene Bestätigungen bei Diktat und Dateiauftrag ab.

## Gleichzeitige Eingaben

Der Browser hält den Entwurf pro Konto, Projekt, Chat und Zweig fest. Ändert sich die gespeicherte Fassung in einem zweiten Fenster, blockiert der Server das Überschreiben und auch das Löschen mit dem älteren Stand. „Entwürfe vergleichen“ stellt beide Texte und ihre Dateibezüge gegenüber. „Meine Fassung sichern“ übernimmt den lokalen Text gegen den zuletzt verglichenen Stand. „Gesicherte Fassung übernehmen“ lädt den Servertext. Keine der beiden Aktionen sendet eine Nachricht an das Modell.

Bei einer unterbrochenen Verbindung bleibt die Eingabe im offenen Fenster. Nach Wiederverbindung versucht der Browser die aktive Fassung erneut zu sichern. Fehlende Anhänge werden als unvollständig markiert. Private Eingaben werden dafür weder im lokalen Browserspeicher noch in einer Offline-Datenbank abgelegt. Vor dem Schließen oder Neuladen die Sicherungswarnung beachten. Die [Browserprüfung](../tests/liveoffice/flows.spec.ts) verwendet zwei echte Fenster und einen simulierten Verbindungsabbruch.
