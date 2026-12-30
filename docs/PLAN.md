# 0.9.0 · Interaktiver Browser und Unraid

Der bisherige Lesemodus verarbeitet öffentliche Inhalte ohne Skripte und Anmeldung. Für Abschnitt 13.2 kommt ein optionaler dritter Container hinzu. Der Webserver behält die Prüfung von Zielen, Konten und Freigaben. Der Browser erhält ein eigenes temporäres Profil je Sitzung. Gespeicherte Arbeitsdaten und die beiden bisherigen Dienste bleiben unabhängig davon nutzbar.

| Anforderung | Umsetzung und Nachweis |
|---|---|
| 05, 13.2, 14 · Isolation | Chromium mit eigener Sandbox im netzlosen Container. [Geprüft](BROWSER.md) mit drei gleichzeitigen Profilen. Cookies und Browserspeicher bleiben getrennt. Sitzungsende und Rechteentzug verwerfen offene Freigaben. |
| 03, 13.2, 16 · Bedienung | 15 Anmeldetests und drei Tests zum Widerruf mit lokaler HTTPS-Seite, JavaScript, Formularversand, Tastatur und Einzelfreigaben in Chromium, Firefox und WebKit, je fünf Fensterbreiten. |
| 09, 11, 13, 16 · offene Prüfungen | [Zustellung](OPERATIONS-TESTS.md#browser-und-benachrichtigungen) an Mailpit und im Chromium-Testprofil geprüft. [Ausstehende Praxistests](ABNAHME.md) separat ausgewiesen. |
| 14–17 · Veröffentlichung | [Upgrade von 0.8.1 und Rückweg](UPGRADE-CHECKS.md) bestanden. 32 Installationsfälle mit DockerMan-Testumgebung. Image-Labels und SHA-256-Prüfsummen für alle drei Archive im Release-Workflow. |

# Masterprompt · Ausbau nach 0.8.1

Ausgangspunkt ist der veröffentlichte Stand 0.8.1 und der vollständige KI-WebUI-Masterprompt vom 28. Dezember. Die Kernstrecke vom Hochladen bis zur Erinnerung ist in [WORKDAY.md](WORKDAY.md) beschrieben. Der Abgleich ergab Lücken bei der Gestaltung einzelner Bereiche, der Nachvollziehbarkeit mehrerer Preisänderungen, der Rückkehr zur geprüften Stelle aus einer Aufgabe und der sichtbaren Auswertung bedingter Zellformate.

| Abschnitt | Arbeitsschritt | Abnahme |
|---|---|---|
| 03.5, 08.1–2, 09.2 | Gestaltung auf markierte Zellen, Absätze und Folienobjekte begrenzen. Änderungen einzeln prüfen und auf derselben Version speichern. | T10–13, T15, T26. Nach dem erneuten Öffnen stimmen Auswahl, Nachbarinhalte, Formeln und ältere Versionen. |
| 07.3, 08.3 | Berechnungen in der Arbeitsmappe bis zu ihren Eingaben nachvollziehen. | T11. Nur tatsächlich geprüfte Werte und verlinkte Zelladressen der verwendeten Version. |
| 05.2, 09, 11 | Einen Termin an eine markierte Stelle binden und Änderungen gezielt prüfen. | T04–06, T19–20. Keine falsche Meldung bei einer Änderung außerhalb des Bereichs. Entzug vor Ausführung und beim Öffnen prüfen. |
| 08.1–2 | Numerische Bedingungen in Excel erstellen, prüfen, ändern und entfernen. | T11, T13, T26. Aktuelle Ergebnisse in der Vorschau, Regel und Zellinhalt nach dem Export prüfen. |
| 15–17 | Regression, unabhängige Office-Prüfung und neue Aufnahmen mit synthetischen Konten. | Getrennt nach lokalen automatisierten Prüfungen, vorhandenen Programmen und ausstehenden Gerätetests dokumentieren. |

Die laufende Entwicklung nutzt die vorhandene SQLite-Datenbank und ihre versionierten Dokumente und Zeitpläne. Tests verwenden getrennte Instanzen und Beispieldaten. Die veröffentlichten Images und bestehende Installationen bleiben unverändert.

### Arbeitsstand vom 30. Dezember 2026

| Bereich | Was sich jetzt prüfen lässt | Grenzen und nächster Schritt |
|---|---|---|
| 03, 07 und 08 · ausgewählte Inhalte | [Office-Tests](DOCUMENT-CHECKS.md#unabhängige-prüfung-der-exporte-am-30-dezember-2026) mit echten Downloads. Nur die gewählten Zellen, die genaue Word-Textstelle oder das gewählte Folienobjekt ändern sich. Excel, Word und PowerPoint 16.0 öffneten alle sieben Prüfdateien. LibreOffice öffnete zwölf Dateien. | Für eigene Vorlagen Schriften, Druckbild und nicht unterstützte Spezialfunktionen gesondert prüfen. |
| 07 und 08 · Excel im Gespräch | [Der Rechenweg](DOCUMENT-CHECKS.md#eine-berechnung-bis-zu-ihren-eingaben-verfolgen) führt vom Bericht über die Summe zurück zur Zeile und zum Preis. Numerische Regeln lassen sich manuell oder im Chat vorbereiten. Der Server prüft Zahl, Vergleich, Ziel und Farbe. Die Regel reagierte auch nach dem Download auf Preisänderungen. | Für mehrteilige Erklärungen sind vollständig belegte Zeilenprodukte nötig. Ein [getrennter Modelltest](WORKDAY.md#mit-einem-eigenen-lokalen-modell-prüfen) ermöglicht den Vergleich mit anderen lokalen Diensten. |
| 05 und 07 · Datenumfang | Bei einer gezielten Bearbeitung enthält der neue Dateiauszug nur die gewählte Stelle. Bei der Gestaltung genügt die Angabe der Stelle. Die [Tests](../tests/test_office_selection.py) decken auch kleine Dateien, benachbarte Absätze und Foliennotizen ab. | Der zuvor freigegebene Verlauf kann bereits Auszüge enthalten. |
| 04 und 08 · Textmodell | Die [optionale lokale Anbindung](LOKALES-MODELL.md) an Qwen3 4B lief auf der CPU. Preisänderung und Rückfrage wurden im Browser und mit dem Sprachdienst geprüft. Die Regel für D2:D4 bestand die getrennte Modellprobe. | Bei den ersten Versuchen unter Last gab es einen Zeitablauf und mit umfangreicherem Kontext falsche Zusatzangaben. Modellantworten gegen die Rechnung prüfen. |
| 09 · Sprache | [Lokale Dienste](VOICE-CHECKS.md) über die Verwaltung eingerichtet und mit deutscher und englischer Sprachausgabe geprüft. Preisauftrag und Rückfrage liefen mit der Teststimme Hedda über Vosk und Whisper ohne Textkorrektur. Die [Korrektur](../tests/voice/transcript.spec.ts) vor dem Versand wurde für C3 und eine Regel in D2:D4 geprüft. Ein vom markierten Bereich abweichendes Ziel pausiert den Sprachchat automatisch. Die Datei ändert sich erst mit der gesonderten Bestätigung. | [Vosk und Whisper](VOICE-CHECKS.md#vergleich-der-lokalen-erkennung) machten bei den synthetischen Beispielen Wortfehler. Hörtest mit echten Mikrofonen und Lautsprechern sowie auf iOS und Android nachholen. |
| 05 und 08 · Lesefreigabe | Beim [Test mit zwei Konten](WORKDAY.md#die-kurze-frage-und-ein-zweites-konto) blieb das Modell privat. Eine Vorschau mit **Ansehen** fragt keinen Bearbeitungsentwurf ab. Die [Dateiauswahl](screens/selection/view-only-picker-360.png) zeigt, wenn die Freigabe zur Verwendung im Chat fehlt. | Ein Widerruf entfernt die Ansicht bei der nächsten Berechtigungsprüfung. Zuvor rechtmäßig angefertigte Kopien bleiben unabhängig. |
| 05 und 11 · Termine | Die [Browserstrecke](../tests/workday/journey.spec.ts) öffnet bei vorhandenem v4 weiterhin die geprüfte Summe in v3 und vergleicht mit v2. Prüfung auch jenseits der ersten 250 Dateien und nach Rechteentzug. Eine widersprüchliche Zelladresse erzeugt keinen Termin. | Die Adresse ist fest. Nach verschobenen Zeilen oder Absätzen prüfen, ob der Termin noch die richtige Stelle überwacht. |
| 08 und 12 · Dateifragen | Die Frage zum aktuellen Dateistand endet bei der angehängten Datei. Die [automatische Suche](RESEARCH.md) plant dafür keine Internetabfrage und reserviert keine zusätzlichen 6.000 Tokens. Eine aus dem vorherigen Beitrag übernommene Datei erfordert vor einer gewünschten Suche die Vorschau. | Für öffentliche Vergleichsdaten einen expliziten Suchauftrag geben. „Nur lokal“ sperrt jeden Webabruf. |
| 14 und 16 · Betrieb | Der [Upgrade-Test](UPGRADE-CHECKS.md) prüfte die ältere und die aktuelle Sicherung online und offline. Zwei verschiedene Fassungen mit gleicher Versionsnummer führen zu keinem falschen Link. Die [Vorschau](../README.md#getrennte-vorschau-unter-windows) mit eigenem Datenvolume lässt sich ohne Modell einrichten. | Überwachungen ohne eindeutigen Vergleichsstand müssen nach Prüfung fortgesetzt werden. Die Vorschau wurde lokal gebaut. |
| 15–17 · Abnahme | Je 1.397 bestandene Serverprüfungen unter Windows und Linux, zwei gesonderte Docker-Fälle, 746 Web-Einheitstests und 444 Browserfälle in 43 Konfigurationen. [Prüfbericht](ABNAHME.md), [Ansichten](BILDER.md) und [Startanleitung](START.md). | Nach den lokalen Regressionstests folgen die externe Anbieter- und Geräteabnahme mit den tatsächlich vorgesehenen Diensten. |

### Ausbau A aus dem Masterprompt

| Abschnitt | Vorhandener Ablauf und Grenze |
|---|---|
| 06 | [Gruppenunterhaltungen](TEAM.md) verwenden den Projektzugriff. Gemeinsame Änderungen und Erwähnungen haben keine Berechtigung für das private Gedächtnis. |
| 11 | [Signierte Ereignisse](EVENTS.md) lösen Aufgaben mit Wiederholungsschutz aus. Die Ereignisquelle erteilt keine pauschale Freigabe für externe Schreibaktionen. |
| 13.2 | [Browser-Arbeitsbereich](BROWSER.md) für bestätigte öffentliche HTTPS-Abrufe, Quellenvergleich und Formularentwürfe. Der optionale interaktive Modus bietet JavaScript, Anmeldung im getrennten Profil und manuellen Versand nach Einzelbestätigung. |
| 13.3 | [Erweiterungen](EXTENSIONS.md) sind an geprüfte Versionen und ihre Abhängigkeiten gebunden. Rechte und Rücknahme bleiben wirksam. |
| 13.4 | [Medien](TIMELINE.md) mit Zeitmarken, Transkripten und Untertiteln sowie [Whiteboard und 3D-Vorschau](CANVAS.md). Die Wiedergabe hängt unter anderem von den Browser-Codecs ab. |
| 14.5 | [Import](IMPORT.md) mit Vorschau, Konfliktbehandlung und Bericht für die dokumentierten Formate. Fehlende Anhänge und nicht unterstützte Felder bleiben außerhalb der Übernahme. |

## Stand 0.8.1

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
