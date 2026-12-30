# Bildschirmansichten

Diese Aufnahmen stammen aus isolierten Testarbeitsbereichen. Die schmale Ansicht verwendet ein emuliertes Smartphone. Die Namen, Dialoge und Dokumentinhalte sind synthetisch.

## Isolierte Browseranmeldung

Die Bilder stammen aus einer Anmeldung beim lokalen Testmuseum. Die Anwendung zeigt den gebundenen Host, die gewählte Seite und ausstehende Freigaben getrennt an. [Anleitung](BROWSER.md)

| Schritt | Desktop | Schmale Ansicht |
|---|---|---|
| Leeres Profil | [Anmeldefelder](screens/browser/login-1440.png) | [Anmeldefelder](screens/browser/login-360.png) |
| Anfrage prüfen | [Freigabe](screens/browser/approval-1440.png) | [Freigabe](screens/browser/approval-360.png) |
| Nach Anmeldung und Pause | [Profil](screens/browser/profile-1440.png) | [Profil](screens/browser/profile-360.png) |

## Mit dem lokalen Textmodell

Die [Browserprobe mit Qwen3 4B](LOKALES-MODELL.md) verwendet die Beispieldatei Kosten.xlsx, echte Modellantworten und je nach Variante eine virtuelle Tonquelle. Die Aufnahmen zeigen auch einen Erkennungsfehler.

| Schritt | Aufnahmen |
|---|---|
| Dienst einrichten | [Breites Fenster](screens/selection/model-1440.png) · [360 Pixel](screens/selection/model-360.png) |
| Auftrag prüfen | [Von Vosk erkannter Satz](screens/selection/model-voice-raw.png) · [Korrigierter Satz mit Zellbezug](screens/selection/model-voice-checked.png) |
| 60 € Mehrkosten nachvollziehen | [Im Textchat](screens/selection/model-reply-1440.png) · [Im Sprachchat](screens/selection/model-voice-reply.png) |

[Vorschlag vor dem Verwerfen](screens/selection/model-discard-1440.png) · [Antwort zur manuell geänderten v3](screens/selection/model-v3-1440.png) · [Vorschau der Erinnerung nach Download der dritten Fassung](screens/selection/model-deadline-1440.png)

### Mit einem zweiten angemeldeten Konto

[Antwort auf die kurze Frage „Warum sind das 60 Euro mehr?“](screens/selection/reference-60.png) · [Lenas Lesefreigabe](screens/selection/model-peer-view.png) · [Dateiauswahl im Chat bei 360 Pixeln](screens/selection/view-only-picker-360.png) · [Danach widerrufener Zugriff](screens/selection/model-peer-revoked.png)

### Mit Whisper und der Teststimme Hedda

| Schritt | Aufnahmen |
|---|---|
| Dienst getrennt einrichten | [360 Pixel](screens/selection/whisper-360.png) · [Deutsch prüfen](screens/selection/whisper-check.png) |
| Beide Sätze ohne Textkorrektur bestätigen | [Auftrag mit C3](screens/selection/whisper-first.png) · [Rückfrage zu 60 €](screens/selection/whisper-second.png) |
| Ergebnis kontrollieren | [Antwort und Rechenweg](screens/selection/whisper-reply.png) · [Erinnerung mit v3](screens/selection/whisper-task.png) |

## Vom Sprachauftrag zur geprüften Änderung

[Automatische Pause bei einem Auftrag für alle Preise trotz markiertem C3](screens/selection/voice-unbound.png) · [Websuche mit angehängter Datei auf 360 Pixel Breite](screens/selection/document-web-360.png)

Die folgenden Aufnahmen zeigen den lokalen Stand nach 0.8.1. Die Sprachtests liefen mit eSpeak NG und Vosk über eine virtuelle Tonquelle. Für die Textantworten und die Darstellung der Verwaltung gab es kontrollierte Testdienste.

| Arbeitsschritt | Desktop | Schmale Ansicht |
|---|---|---|
| Sprache einrichten und Text korrigieren | [Zellbereich und korrigierter Auftrag](screens/selection/voice-rule-confirm.png) | [Lokale Dienste](screens/selection/voice-preset.png) · [Unkorrigierter Sprachtext](screens/selection/voice-review-360.png) |
| Den Entwurf prüfen | [Speicherpreis und drei Folgerechnungen](screens/selection/voice-price-draft.png) · [Schwellenregel nach Sprachauftrag](screens/selection/voice-rule-review.png) | [Regel im Chat prüfen](screens/selection/rule-review-360.png) |
| Farben für eine Auswahl wählen | [Zellbereich](screens/selection/palette-1440.png) · [Ergebnis](screens/selection/selected-1440.png) · [Wort im DOCX](screens/selection/word-selection.png) | [Auswahl](screens/selection/palette-360.png) · [Ergebnis](screens/selection/selected-360.png) |
| Excel-Werte bedingt hervorheben | [Regel bearbeiten](screens/selection/rule-1440.png) · [Regel als Vorschlag](screens/selection/rule-review-1440.png) | [Regel bearbeiten](screens/selection/rule-360.png) |
| Eingaben einer Formel prüfen | [Rechenweg](screens/selection/calculation-1440.png) | [Rechenweg](screens/selection/calculation-390.png) |
| Eine Summe überwachen | [Termin](screens/selection/task-selection.png) · [Geprüfte Fassungen](screens/selection/task-versions.png) · [Preisänderung](screens/selection/calculation-versions.png) | [Vergleich von v2 und v3](screens/selection/calculation-versions-360.png) |

Die Abläufe stehen in den Tests für [Sprachtexte](../tests/voice/transcript.spec.ts), [Verbindungen](../tests/providers/catalog.spec.ts), [Office](../tests/liveoffice/flows.spec.ts) und [Aufgaben](../tests/workday/journey.spec.ts).

## Weitere Ansichten

| Ansicht | Desktop | Mobilgerät |
| --- | --- | --- |
| Neuer Chat | [Hell](screens/desktop/chat.png) · [Dunkel](screens/desktop/start-dark.png) | [Hell](screens/mobile/chat.png) · [Dunkel](screens/mobile/start-dark.png) |
| Werkzeuge im Eingabefeld | [Plus](screens/desktop/plus-dark.png) | [Plus](screens/mobile/plus-dark.png) |
| Modellwahl | [Modelle](screens/desktop/models.png) | [Modelle](screens/mobile/models.png) |
| Denkaufwand | [Regler](screens/desktop/effort-dark.png) | [Regler](screens/mobile/effort-dark.png) |
| Laufende Antwort | [Chat](screens/desktop/response-dark.png) | [Chat](screens/mobile/response-dark.png) |
| Dateien vor dem Öffnen | [XLSX und DOCX im Chat](screens/desktop/attachments.png) | [Anhänge](screens/mobile/attachments.png) |
| Aktivität | [Denkphase](screens/output/desktop/thinking.png) · [Code](screens/output/desktop/code.png) | [Recherche](screens/output/mobile/research.png) · [Quellen](screens/output/mobile/evidence.png) |
| Dokumentvergleich | [Excel](screens/desktop/office.png) | [Excel](screens/mobile/office.png) |
| Live-Aufbau mit Summenzeile und Diagramm | [Kostenplan](screens/desktop/cost-sheet.png) | [Kostenplan](screens/mobile/cost-sheet.png) |
| Abhängigkeiten über zwei Blätter | [Zellbezüge](screens/desktop/cell-links.png) | [Zellbezüge](screens/mobile/cell-links.png) |
| Beleg zum ausgewählten Satz | [Textstelle](screens/desktop/source-passage.png) | [Textstelle](screens/mobile/source-passage.png) |
| Sprachchat | [Mikrofon](screens/voice/desktop/listening.png) · [Unterbrechung](screens/voice/desktop/interruption.png) | [Mikrofon](screens/voice/mobile/listening.png) · [Unterbrechung](screens/voice/mobile/interruption.png) |
| Gedächtnis | [Erinnerungen](screens/desktop/memory.png) | [Erinnerungen](screens/mobile/memory.png) |
| Aufgaben | [Zeitplan](screens/desktop/tasks.png) | [Zeitplan](screens/mobile/tasks.png) |
| Verbindungen | [Anbieter](screens/desktop/connections.png) | [Anbieter](screens/mobile/connections.png) |
| Gruppenrechte | [Gruppen](screens/desktop/groups.png) | [Gruppen](screens/mobile/groups.png) |
| Bibliothek | [Dateien](screens/desktop/library.png) | [Dateien](screens/mobile/library.png) |
| Betrieb | [Diagnose](screens/operations/desktop-health.png) · [Datenschutz](screens/operations/desktop-privacy.png) | [Diagnose](screens/operations/mobile-health.png) · [Datenschutz](screens/operations/mobile-privacy.png) |

Weitere Ansichten zeigen die Bearbeitung von [Word](screens/desktop/word.png) und [PowerPoint](screens/desktop/slides.png), die [Live-Vorschau](screens/output/desktop/draft.png) sowie [Diktat und Sprachchat](screens/voice/README.md). Eine [lokale Aufnahme mit Testdaten](BROWSER-REGRESSION.md) dokumentiert die Übergänge beim Schreiben und beim Wechsel zu Excel.
