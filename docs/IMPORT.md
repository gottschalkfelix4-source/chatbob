# Chats und Vorlagen übernehmen

Unter **Einstellungen → Datenschutz → Chats und Vorlagen importieren** öffnest du den Import. Du brauchst die Rechte für Chat und Upload und eine aktive Anmeldung im Browser. Der Ablauf löst keine KI-Anfrage und keinen Werkzeugaufruf aus.

1. Wähle eine UTF-8-JSON-Datei oder ein ZIP-Archiv. Mit **Vorschau öffnen** lädst du die gesamte Datei auf deinen Chatbob-Server. Falls ein Archiv zusätzliche private Informationen enthält, wähle vorab nur die gewünschten JSON-Dateien aus.
2. Prüfe Titel, Texte, Verzweigungen und ausgelassene Beiträge. Chatbob zeigt die erkannten Formate an. Die Herkunft der Datei bleibt unbestätigt. Prüfe die Texte auf sensible Daten, Links und Anweisungen fremder Autoren.
3. Markiere einzelne Einträge oder suche nach Titeln und wähle die Treffer aus. Bei gleichem Namen kannst du einen Nummernzusatz oder das Überspringen wählen. Vorhandene Inhalte bleiben erhalten. Bereits aus demselben Textbestand übernommene Einträge im aktiven privaten Bereich werden übersprungen.
4. Wenn gewünscht, ordne Anhänge von Chatbob-Nachrichten und Vorlagen einzeln zu. Die Liste bietet maximal zehn eigene Dateien außerhalb von Projekten an, deren aktuelle Version den gleichen SHA-256-Inhaltshash hat. Ohne bestätigte Zuordnung wird kein Anhang übernommen. Eine geänderte Auswahlgrundlage erfordert eine neue Vorschau. Die lokale Einschränkung eines zugeordneten Dokuments gilt für den Chat oder die Vorlage.
5. Standardmäßig bleiben übernommene Inhalte nur lokal nutzbar. Die Option **Importierte Beiträge beim Weiterschreiben als KI-Kontext verwenden** ist zunächst ausgeschaltet. Unabhängig davon bleiben die Chats für die automatische Suche im Verlauf anderer Chats ausgeschlossen. Persönliche Anweisungen, Modellzugänge und Freigaben aus der Quelle werden verworfen. Die manuelle Chatbob-Suche findet die übernommenen Texte.
6. Mit **privat übernehmen** legst du die Auswahl in deinem Konto an. Auf dem Bildschirm siehst du die neuen Namen, ausgelassene Beiträge, zugeordnete Dateien und Konflikte. Du kannst einen übernommenen Chat direkt öffnen. Der herunterladbare JSON-Bericht nennt pro Eintrag Position, Typ, Quellformat, Ergebnis, lokale Einschränkung und Zählwerte. Er enthält keine Texte, Namen, Dateiverweise oder internen Kennungen.

[Desktop-Vorschau](screens/desktop/import.png) · [Mobil-Vorschau](screens/mobile/import.png)

## Einen Chat oder eine Vorlage exportieren

- Öffne das Menü des Chats und wähle **Exportieren**. Für eine spätere Übernahme eignet sich JSON. Der Einzel-Export enthält den gewählten Zweig. Das ZIP unter **Einstellungen → Datenschutz → Persönliche Daten exportieren** enthält alle zugänglichen Zweige eigener gespeicherter Chats und die Fassungen eigener Dateien. Die Browserexporte verwenden innerhalb jedes Gesprächs eigene Nachrichtennummern. Die gesonderte [Plattform-API](API.md) behält ihre Nachrichten-IDs zum Fortsetzen eines Chats.
- Öffne **Entdecken → Vorlagen** und wähle bei deiner Vorlage **Mehr zu … → Vorlage als JSON exportieren**. Du benötigst das Chat- und Exportrecht. Bei einer zwischenzeitlich geänderten Version musst du die Liste aktualisieren.
- Die Vorlagendatei enthält Text, Platzhalter, Beschreibung, Ausgabeformat und die eingestellte Arbeitsweise. **Prüfe auch diese Felder** in der Vorschau, da sie die spätere Verwendung beeinflussen. Bei referenzierten Dateien werden nur Name, Version und Inhaltsprüfsumme aufgeführt, sofern du diese Fassung verwenden und herunterladen darfst. Fehlt die Berechtigung, zeigt die Vorschau die Anzahl der bereits beim Export ausgelassenen Verweise. Lokale Einschränkungen aus eingebundenen Quellen bleiben bestehen.
- Lade benötigte Dateien separat in deine private Bibliothek der Zielinstallation hoch. Prüfe danach die Vorschau und wähle die passende Fassung aus. Für **Dateikopie** brauchst du genau eine passende DOCX- oder PPTX-Datei sowie Office- und Exportrecht. Fehlt die Datei oder das Recht, lässt sich diese Vorlage nicht auswählen. Chatbob prüft die Platzhalter beim Speichern erneut.
- Gehe mit dem persönlichen ZIP wie mit einem privaten Archiv um. Es kann eigene Originaldateien, persönliche Angaben und Nachrichten im Klartext enthalten. Für die Weitergabe einer einzelnen Vorlage verwende die Einzeldatei und kontrolliere den Text vorab.

## Unterstützte Daten

| Quelle | Gelesene Felder |
| --- | --- |
| Chatbob | Einzelner Chat im Format `chatbob/1`, Einzelvorlage `chatbob-template/1` oder ZIP aus dem persönlichen Export mit `chat/*.json`, `snapshot/*.json`, `template/*.json` und dem Index für die Vorlagennamen. Momentaufnahmen werden private Chatkopien. |
| [ChatGPT-Datenexport](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data) | Gespräche mit `mapping`, `parent` und `current_node`, sichtbare Textteile der Benutzer- und Assistentenrollen. Im ZIP werden `conversations.json` sowie nummerierte Dateien wie `conversations-000.json` auf oberster Ebene gelesen. |
| [Open WebUI](https://docs.openwebui.com/features/chat/chat-export-format/) | Einzelne Gespräche und Listen mit optionaler `chat`-Hülle, Verzweigungen aus `history.messages` und `currentId`, ersatzweise eine lineare Nachrichtenliste. Im ZIP wird `chats.json` gelesen. |
| [Open-WebUI-Vorlagen](https://docs.openwebui.com/features/prompts/) | JSON-Einträge mit `command`, `title` und `content`, einzeln oder als Liste. Im ZIP wird `prompts.json` gelesen. Der Vorlagentext bleibt erhalten. Quellspezifische Eingabefelder müssen ggf. angepasst werden. |

Fremde Bezeichner dienen ausschließlich zur Rekonstruktion des Nachrichtenbaums innerhalb eines Eintrags. Eigentümer, IDs und Zeitstempel entstehen neu. Versteckte System- und Werkzeugnachrichten, erkannte Denkprotokolle, Binärdaten, Fremdquellen und vorkonfigurierte Aktionen werden ausgelassen. Bei Anzeichen für Zugangsdaten, etwa privaten Schlüsseln, Bearer-Werten oder explizit eingetragenen Passwörtern, wird der betroffene Eintrag vor der Vorschau ausgeschlossen. Andere Einträge bleiben auswählbar. Die Prüfung kann auch Beispiele erfassen und erkennt nicht jedes Geheimnis. Prüfe Freitext und Dateinamen vor dem Import. Vorschautexte erscheinen ohne aktives HTML. Der Import ruft keine verlinkten Ressourcen ab.

## Grenzen und Prüfung

Die Grenze für die Originaldatei und für die Summe der geöffneten JSON-Einträge im Archiv beträgt jeweils 16 MiB. Es gelten höchstens 500 Einträge, 12.000 sichtbare Beiträge, 500 Anhangsverweise und 850 Beiträge je Zweig. ZIPs dürfen maximal 2.000 Einträge enthalten. Archive mit verschlüsselten Einträgen, symbolischen Links oder unerlaubten Pfaden werden abgewiesen. Es findet keine Extraktion auf das Dateisystem statt.

Die Vorschau speichert keine Arbeitskopie im Chatbob-Datenbestand. Eine fünf Minuten gültige Bestätigung bindet die Eingabebytes und die Sitzung. Der Browser überträgt die Datei zur Übernahme erneut. Der Server prüft die Berechtigungen und Zuordnungen erneut und speichert die Auswahl in einer Transaktion. Das Prüfprotokoll enthält Zählwerte. Bei Abbruch vor der Übernahme bleiben keine Einträge zurück.

```powershell
uv run python -m pytest -q tests/test_imports.py tests/test_import_templates.py tests/test_exports.py tests/test_provenance.py
npx.cmd vite build --outDir .local/operations-ui/dist
npx.cmd playwright test --config tests/operations/playwright.config.ts transfer.spec.ts
npx.cmd playwright test --config tests/media/playwright.config.ts import.spec.ts
```

Die Tests verwenden synthetische Daten und temporäre Konten. Sie decken den Chatbob-Rundlauf, Beispielstrukturen beider Fremdformate, private Vorschau, Verzweigungen, Wiederholung, veränderte Dateien, entfallene Rechte und die mobile Bedienung ab. Der Vorlagentest führt den Einzel-Export, die Vorschau, eine Namenskollision, die Dateizuordnung und das Speichern des Berichts bei 390 und 1440 Pixeln Breite unter einem Pfadpräfix aus. Die Servertests prüfen zusätzlich DOCX und PPTX, entzogene Dateifreigaben, abgelaufene Bestätigungen und den Weiterimport älterer ZIP-Archive. Abweichende Exportversionen einzelner Anbieter können Anpassungen erfordern.
