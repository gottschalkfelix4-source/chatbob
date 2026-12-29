# Geprüfte Erweiterungen

Unter **Entdecken → Assistenten oder Vorlagen → Erweiterungen** steht die interne Galerie. Sie zeigt freigegebene Versionen von Assistenten, Vorlagen und Werkzeugen. Sie lädt keine ausführbaren Erweiterungsdateien.

## Eine Version veröffentlichen

1. Die Quelle speichern. Assistenten zuerst im privaten Testgespräch prüfen und veröffentlichen. Die gewünschten Konten oder Gruppen brauchen bereits **Verwenden** für die Quelle. Die prüfende Verwaltung braucht diese Rechte ebenfalls, einschließlich des Zugriffs auf benötigte Abhängigkeiten.
2. **Einreichen** öffnen, eine Quelle auswählen und Definition, Datenziele, Rechte und Zielgruppe prüfen. Für eigene Vorlagen und Assistenten braucht man das Freigaberecht. Werkzeuge kann nur die Verwaltung einreichen.
3. Unter **Prüfung und Verlauf** kann die Verwaltung ablehnen oder die Prüfung ausdrücklich bestätigen. Anschließend muss dasselbe Verwaltungskonto die Veröffentlichung separat bestätigen. Ein Verwaltungskonto kann eigene Einträge prüfen. Eine organisatorische Trennung der Rollen ist möglich.
4. Unter **Prüfung und Verlauf** lässt sich der Galeriezugriff jederzeit einschränken.

## Den Galeriezugriff zurücknehmen

Über **Zielgruppe verkleinern** können das einreichende Konto und die Verwaltung einzelne Konten oder Gruppen aus einer veröffentlichten Version entfernen. Dazu die zu entfernenden Freigaben auswählen, die Zahl der verbleibenden Freigaben prüfen und die Rücknahme bestätigen. Mindestens eine Freigabe muss übrig bleiben. Die Zahl bezeichnet Konten und Gruppen, keine Personenzahl. Die Mitgliederlisten bleiben privat.

Wer über mehrere Freigaben zugreift, behält die übrigen Zugänge. Ist Lin ausdrücklich ausgewählt und gleichzeitig Mitglied der ausgewählten Gruppe Seminar, bleibt der Zugriff über Seminar bestehen, wenn nur das Konto Lin abgewählt wird. Die ursprüngliche Prüfung bleibt an die damalige Zielgruppe gebunden. Um entfernte Freigaben wieder hinzuzunehmen, die Veröffentlichung vollständig zurückziehen und erneut zur Prüfung einreichen.

**Zurückziehen** beendet den gesamten Eintrag. Geht dem einreichenden oder prüfenden Konto der Zugriff auf die Quelle verloren, kann es die aktive Veröffentlichung weiterhin zurückziehen. Dafür sieht es im Verlauf einen neutralen Eintrag ohne Namen, Definition oder Empfänger. **Direkte Freigaben der Quelle bleiben eigenständig.** Um auch diese Zugänge zu schließen, die Freigaben an der Quelle ändern und Gruppenmitgliedschaften berücksichtigen.

## Wirkung und Grenzen

Die Galerie erteilt keine zusätzlichen Rechte. Sie bindet einen Versionsstand, dessen Abhängigkeiten und ausgewählte direkte Freigaben einschließlich Fristen an die Prüfung. Eine neue Quellversion, ein Eigentumswechsel oder die Rücknahme einer ursprünglich ausgewählten Freigabe an der Quelle beendet den ganzen Eintrag. Das gilt auch für eine inzwischen aus der Galerie entfernte Freigabe.

Beim Abruf und bei der Verwendung prüft der Server die Gruppen des zugreifenden Kontos sowie die aktuellen Rechte des einreichenden und prüfenden Kontos erneut. Das umfasst benötigte Referenzdateien, Modelle, Verbindungen und Werkzeuge. Fehlt vorübergehend ein benötigtes Recht, bleibt der Eintrag gesperrt. Nach Wiederherstellung dieses Rechts kann die unveränderte Veröffentlichung wieder verfügbar sein. Für einen endgültigen Entzug **Zurückziehen** wählen. Die persönlichen Werkzeugzugänge der Prüfenden werden dafür weder abgefragt noch eingesetzt.

Bei Dokument- und Präsentationsvorlagen mit Dateikopie sind auch Bearbeitungs- und Downloadrechte an der Originaldatei sowie gegebenenfalls das Bearbeitungsrecht im Projekt erforderlich. Diese Rechte prüft der Server ebenfalls vor dem Speichern der Kopie.

Der Aufruf öffnet den gewohnten Assistenten, das Vorlagenformular oder die Werkzeugvorschau. Die Galerie prüft vor dem Versand mit einem Assistenten, beim Einsetzen einer Vorlage sowie bei Vorschau, Freigabe und Ausführung eines Werkzeugs erneut den Verzeichnisstand. Vor dem Werkzeugversand verhindert ein Entzug den Aufruf. Trifft eine Leseantwort nach dem Entzug ein, verwirft der Server das Ergebnis. Bereits übermittelte Daten lassen sich nicht zurückholen. Bereits eingefügter Text und tatsächlich abgeschlossene Aktionen bleiben erhalten. Ausführung, Kosten und Empfänger folgen den regulären Auftragsprüfungen.

Die Tabelle `extension_releases` referenziert die vorhandenen Versionen. Eine teilweise Rücknahme markiert die betroffene Freigabe darin mit einem Zeitstempel. Dadurch bleibt die ursprüngliche Prüfung nachvollziehbar. Der Server gleicht die verbleibende Auswahl samt angezeigten Namen vor jeder weiteren Einschränkung ab. Bei einer gleichzeitigen Änderung wird der Dialog aktualisiert und eine neue Entscheidung benötigt. Beim vollständigen Zurückziehen wird die gespeicherte Empfängerliste geleert.

Das Audit erhält Ereignis und technische Kennungen. Es speichert dabei keine Nutztexte, Kontonamen oder Zugangsdaten. Die Kontolöschung entfernt die Zuordnung zum handelnden Konto. Sicherungen lassen Galerieeinträge aus. Nach einer Wiederherstellung müssen die erhaltenen Quellen neu geprüft werden.

[Galerie](screens/extensions/gallery.png) · [Touch](screens/extensions/gallery-mobile.png) · [Zielgruppe verkleinern](screens/extensions/withdraw-mobile.png) · [Assistent](screens/extensions/assistant.png) · [Werkzeug](screens/extensions/tool.png)

## Offline-Prüfung

```powershell
uv run --offline --frozen pytest tests/test_extension_directory.py tests/test_assistant_templates.py tests/test_assistants.py tests/test_tools.py tests/test_boundaries.py tests/test_chat.py -q
.\node_modules\.bin\vite.cmd build --outDir .local/extension-checks/dist
.\node_modules\.bin\playwright.cmd test --config tests/extensions/playwright.config.ts --reporter=list
```

Am 29.12.2026 bestanden 55 Serverprüfungen einschließlich 19 Verzeichnisfällen und sechs Browserabläufe mit Desktop und emuliertem Touch. Der Browser nutzt eine temporäre Instanz auf `127.0.0.1:18427` mit künstlichen Inhalten. Testmodell und Werkzeug liefern Antworten im Prozess. Die Prüfungen umfassen den Entzug vor und nach dem simulierten Werkzeugversand, fehlende Dateirechte der verantwortlichen Konten, verworfene DOCX- und PPTX-Kopien nach dem Widerruf sowie die Wiederherstellung ohne erneute Veröffentlichung.

Der Browser prüft zusätzlich einen bereits geöffneten Vorlagendialog nach dem Widerruf, eine parallel geänderte Auswahl und die verbleibenden Gruppenfreigaben bei 360 × 800 CSS-Pixeln. Auf echten Mobilgeräten und mit externen Werkzeugen wurde diese Änderung nicht geprüft.
