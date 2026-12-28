# Geprüfte Erweiterungen

Unter **Entdecken → Assistenten oder Vorlagen → Erweiterungen** steht die interne Galerie. Sie zeigt freigegebene Versionen von Assistenten, Vorlagen und Werkzeugen. Sie lädt keine ausführbaren Erweiterungsdateien.

## Eine Version veröffentlichen

1. Die Quelle speichern. Assistenten zuerst im privaten Testgespräch prüfen und veröffentlichen. Die gewünschten Konten oder Gruppen brauchen bereits **Verwenden** für die Quelle. Die prüfende Verwaltung braucht diese Rechte ebenfalls, einschließlich des Zugriffs auf benötigte Abhängigkeiten.
2. **Einreichen** öffnen, eine Quelle auswählen und Definition, Datenziele, Rechte und Zielgruppe prüfen. Für eigene Vorlagen und Assistenten braucht man das Freigaberecht. Werkzeuge kann nur die Verwaltung einreichen.
3. Unter **Prüfung und Verlauf** kann die Verwaltung ablehnen oder die Prüfung ausdrücklich bestätigen. Anschließend muss dasselbe Verwaltungskonto die Veröffentlichung separat bestätigen. Ein Verwaltungskonto kann eigene Einträge prüfen. Eine organisatorische Trennung der Rollen ist möglich.
4. Über **Zurückziehen** kann das einreichende Konto oder die Verwaltung die Veröffentlichung zurücknehmen. Berechtigungen der Quelle bleiben separat bestehen. Um auch den direkten Zugriff zu beenden, deren Freigaben ändern.

## Wirkung und Grenzen

Die Galerie erteilt keine zusätzlichen Rechte. Sie bindet einen Versionsstand, dessen Abhängigkeiten und ausgewählte direkte Freigaben einschließlich Fristen an die Prüfung. Sie zeigt den jeweils freigegebenen Stand. Eine neue Quellversion, ein Eigentumswechsel oder die Rücknahme einer ausgewählten Freigabe beendet den Eintrag. Geänderte Modell- und Werkzeugziele oder fehlende Referenzrechte verhindern die Verwendung. Die Zugehörigkeit zu einer berechtigten Gruppe wird beim Abruf neu geprüft.

Der Aufruf öffnet den gewohnten Assistenten, das Vorlagenformular oder die Werkzeugvorschau. Die Galerie prüft vor dem Versand mit einem Assistenten, beim Einsetzen einer Vorlage sowie bei Vorschau, Freigabe und Ausführung eines Werkzeugs erneut den Verzeichnisstand. Bereits eingefügter Text und tatsächlich abgeschlossene Aktionen bleiben erhalten. Ausführung, Kosten und Empfänger folgen den regulären Auftragsprüfungen.

Die Tabelle `extension_releases` referenziert die vorhandenen Versionen. Das Audit erhält Ereignis und technische Kennungen. Es speichert dabei keine Nutztexte, Kontonamen oder Zugangsdaten. Die Kontolöschung entfernt die Zuordnung zum handelnden Konto. Sicherungen lassen Galerieeinträge aus. Nach einer Wiederherstellung müssen die erhaltenen Quellen neu geprüft werden.

[Galerie](screens/extensions/gallery.png) · [Touch](screens/extensions/gallery-mobile.png) · [Assistent](screens/extensions/assistant.png) · [Werkzeug](screens/extensions/tool.png)

## Offline-Prüfung

```powershell
uv run --frozen pytest tests/test_extension_directory.py tests/test_assistants.py tests/test_tools.py tests/test_boundaries.py tests/test_chat.py -q
.\node_modules\.bin\vite.cmd build --outDir .local/extension-checks/dist
.\node_modules\.bin\playwright.cmd test --config tests/extensions/playwright.config.ts --reporter=list
```

Der lokale Prüflauf bestand 38 Serverfälle einschließlich neun neuer Verzeichnisfälle und vier Browserabläufe mit Desktop und emuliertem Touch. Der Browser nutzt eine temporäre Instanz auf `127.0.0.1:18427` mit künstlichen Inhalten. Testmodell und Werkzeug liefern Antworten im Prozess. Die Prüfungen umfassen den Widerruf zwischen Freigabe und Ausführung, unbefugte Konten, fehlende Dateirechte und die Wiederherstellung ohne erneute Veröffentlichung.
