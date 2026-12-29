# Masterprompt · Stand 0.8.1

0.8.1 ergänzt [Folgeaufträge für Office-Dateien](DOCUMENT-CHECKS.md#gestaltung-und-inhalt-per-folgeauftrag-ändern). Die Gestaltung gilt für die gesamte Datei. Werte und Gestaltung lassen sich vor dem Speichern getrennt auswählen.

Ausgangspunkt für diese Version ist v0.7.1. Das Projekt verwendet FastAPI, SQLite, React und einen separaten Office-Dienst. Daten und Zugriffsbeschränkungen bestehender Installationen bleiben erhalten. Die [Prüfprotokolle](ABNAHME.md) und die [Versionsübersicht](../STATUS.md) trennen die einzelnen Stände.

Für 0.8.0 stehen fünf zusammenhängende Abläufe im Vordergrund. Abschnitt 04 behandelt die Herkunft von Modellgrenzen und die wirksamen Parameter. In 07 und 12 führt ein Quellenverweis zur verwendeten Textstelle. In 08 lassen sich Rechentabellen erstellen, prüfen und erweitern. Die Abschnitte 09 und 11 verbinden Sprachbefehle mit der Terminvorschau und der Prüfung einer bestimmten Datei. Die Tabelle ordnet auch die bereits bestehenden Funktionen den Abnahmetests zu.

| Anforderungen | Schwerpunkt | Prüfverfahren und Stand |
|---|---|---|
| 01–03 · Bedienung | Kompakter Chat, Menü, Sprünge, Einstellungen, mobile Bedienung und Tastatur | T07–09, T26. [Einstellungen](SETTINGS.md), [Tastatur, 200 % Zoom und Browser](ACCESSIBILITY.md) einschließlich automatischer Prüfungen |
| 04 · Anbieter | Modellkatalog, wirkliche Ziele und Grenzen, Kosten und Parameter | T02, T08, T09, T25, T28. [Protokolltests](PROVIDER-CHECKS.md) und Paare gleichnamiger Modelle. Ein echter OpenAI-kompatibler Anbieter mit acht Modellen |
| 05 · Konten | Lebenszyklus, Gruppen, Rechte, Kontingente und laufende Aufträge | T01, T04–06, T09, T20. [Konten](ACCOUNTS.md), [SSO](SSO.md), gleichzeitige Einladungen und Entzug während laufender Arbeit mit Testkonten |
| 06 · Gespräche | Verlauf, Stream, Stoppen, Team, Freigaben, Rückkehr | T07, T08, T18, T28. Unterbrochene Bestätigung, Modellvergleich und Wiederanmeldung in getrennten Sitzungen geprüft |
| 07 · Bibliothek | Berechtigungen, Suchqualität, Fundstellen und Versionen | T03, T05, T14, T18, T21, T23. [Bibliothek und Projekte](LIBRARY.md), [Medien](TIMELINE.md) und [Wissen](KNOWLEDGE.md). Exakte Sprünge, sichtbare Dubletten und Zugriffswechsel geprüft |
| 08 · Office | Im selben Dokument weiterarbeiten, gezielte Änderungen, verworfene und gespeicherte Stände | T10–14. [Änderungen und Dateiprüfung](DOCUMENT-CHECKS.md) mit Bereich, Textauswahl, konkurrierenden Entwürfen und echten Modellvorschlägen |
| 09 · Sprache | Start, Eingabe- und Ausgabegeräte, Unterbrechung, Office-Aufträge | T03, T06, T15–16. [Browser, Gerätesimulation und lokale Spracherkennung](VOICE-CHECKS.md) sowie echte Dienste mit synthetischer Aufnahme. Akustik im Raum offen |
| 10 · Personalisierung | Eigene Vorgaben, selektives Merken, Verlauf, Datenbereiche | T17–18, T21, T23. [Vorschau, Korrektur und Abschottung](MEMORY-CHECKS.md) mit mehreren Konten |
| 11 · Termine | Ausführung, Kontowechsel, Zeitumstellung, Wiederanlauf | T06, T19–20. [Kalender, Wiederanlauf und Projektaufgaben](TASKS.md), auch mit nachträglichem Rechteentzug |
| 12 · Recherche | Plan, Zwischenstände, Abbruch, Fortsetzung, Bericht | T21–23. [Mehrstufige Recherche](RESEARCH.md) mit gezielten Fehlern und Widersprüchen, Neustart und neuer Freigabe |
| 13 · Werkzeuge | Begrenzte Aktionen, isolierte Analyse, Assistenten und Medien | T03, T18, T23–25, T28. [Konnektoren](CONNECTORS.md), [Assistenten](ASSISTANTS.md), [Datenanalyse](ANALYSIS.md), [Code](CODE.md) und [Browser](BROWSER.md) mit isolierten Daten |
| 14 · Verwaltung | Einstellungen, Datenschutz, Diagnose, Wiederherstellung und API | T01–06, T20–21, T24–27. [Betriebsprüfungen](OPERATIONS-TESTS.md) und getrennte Umgebung für Update und Rücksicherung |
| 15–17 · Abnahme | Prüfläufe, Leistungswerte, Screenshots, Betriebsweg und Rückfall | [Prüfprotokoll](ABNAHME.md), [Bildschirmansichten](BILDER.md), [Browserprüfungen](BROWSER-REGRESSION.md) und [Wiederherstellung](UPGRADE-CHECKS.md). Lastprüfung mit zwei Konten, acht Browserfenstern und je 1.200 Chats |

### Abgrenzung

Die eigentliche Geräteakustik, mobile Systemdialoge, eine vollständige manuelle Prüfung mit Bedienhilfen sowie nicht eingerichtete Drittanbieter hängen von der jeweiligen Installation ab. Prüfungen mit synthetischen Konten, Dateien und lokalen Dienstsimulationen ersetzen diese Nachweise nicht. Bestehende Konten und produktive Dokumente sind keine Testdaten. Die Überprüfung eines ausgelieferten Servers beschränkt sich auf die freigegebene Anwendung und technisch erforderliche Zustandsdaten.
