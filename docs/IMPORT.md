# Chats und Vorlagen übernehmen

Unter **Einstellungen → Datenschutz → Chats und Vorlagen importieren** öffnest du den Import. Du brauchst die Rechte für Chat und Upload und eine aktive Anmeldung im Browser. Der Ablauf löst keine KI-Anfrage und keinen Werkzeugaufruf aus.

1. Wähle eine UTF-8-JSON-Datei oder ein ZIP-Archiv. Mit **Vorschau öffnen** lädst du die gesamte Datei auf deinen Chatbob-Server. Falls ein Archiv zusätzliche private Informationen enthält, wähle vorab nur die gewünschten JSON-Dateien aus.
2. Prüfe Titel, Texte, Verzweigungen und ausgelassene Beiträge. Chatbob zeigt die erkannten Formate an. Die Herkunft der Datei bleibt unbestätigt. Prüfe die Texte auf sensible Daten, Links und Anweisungen fremder Autoren.
3. Markiere einzelne Einträge oder suche nach Titeln und wähle die Treffer aus. Bei gleichem Namen kannst du einen Nummernzusatz oder das Überspringen wählen. Vorhandene Inhalte bleiben erhalten. Bereits aus demselben Textbestand übernommene Einträge im aktiven privaten Bereich werden übersprungen.
4. Wenn gewünscht, ordne Anhänge von Chatbob-Nachrichten einzeln zu. Die Liste bietet maximal zehn eigene Dateien außerhalb von Projekten an, deren aktuelle Version den gleichen SHA-256-Inhaltshash hat. Ohne bestätigte Zuordnung wird kein Anhang übernommen. Eine geänderte Auswahlgrundlage erfordert eine neue Vorschau. Die lokale Einschränkung eines zugeordneten Dokuments gilt für den Chat.
5. Standardmäßig bleiben übernommene Inhalte nur lokal nutzbar. Die Option **Importierte Beiträge beim Weiterschreiben als KI-Kontext verwenden** ist zunächst ausgeschaltet. Unabhängig davon bleiben die Chats für die automatische Suche im Verlauf anderer Chats ausgeschlossen. Persönliche Anweisungen, Modellzugänge und Freigaben aus der Quelle werden verworfen. Die manuelle Chatbob-Suche findet die übernommenen Texte.
6. Mit **privat übernehmen** legst du die Auswahl in deinem Konto an. Der Bericht enthält neue Namen, ausgelassene Beiträge, zugeordnete Dateien und Konflikte. Er kann als JSON gespeichert werden. Die einzelnen Chats lassen sich direkt aus dem Bericht öffnen.

[Desktop-Vorschau](screens/desktop/import.png) · [Mobil-Vorschau](screens/mobile/import.png)

## Unterstützte Daten

| Quelle | Gelesene Felder |
| --- | --- |
| Chatbob | Einzelner Chat im Format `chatbob/1` oder ZIP aus dem persönlichen Export mit `chat/*.json`, `snapshot/*.json`, `template/*.json` und dem Index für die Vorlagennamen. Momentaufnahmen werden private Chatkopien. |
| [ChatGPT-Datenexport](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data) | Gespräche mit `mapping`, `parent` und `current_node`, sichtbare Textteile der Benutzer- und Assistentenrollen. Im ZIP werden `conversations.json` sowie nummerierte Dateien wie `conversations-000.json` auf oberster Ebene gelesen. |
| [Open WebUI](https://docs.openwebui.com/features/chat/chat-export-format/) | Einzelne Gespräche und Listen mit optionaler `chat`-Hülle, Verzweigungen aus `history.messages` und `currentId`, ersatzweise eine lineare Nachrichtenliste. Im ZIP wird `chats.json` gelesen. |
| [Open-WebUI-Vorlagen](https://docs.openwebui.com/features/prompts/) | JSON-Einträge mit `command`, `title` und `content`, einzeln oder als Liste. Im ZIP wird `prompts.json` gelesen. Der Vorlagentext bleibt erhalten. Quellspezifische Eingabefelder müssen ggf. angepasst werden. |

Fremde Bezeichner dienen ausschließlich zur Rekonstruktion des Nachrichtenbaums innerhalb eines Eintrags. Eigentümer, IDs und Zeitstempel entstehen neu. Versteckte System- und Werkzeugnachrichten, erkannte Denkprotokolle, Binärdaten, Fremdquellen und vorkonfigurierte Aktionen werden ausgelassen. In Freitext können trotzdem personenbezogene Angaben oder Geheimnisse stehen. Vorschautexte erscheinen ohne aktives HTML. Der Import ruft keine verlinkten Ressourcen ab.

## Grenzen und Prüfung

Die Grenze für die Originaldatei und für die Summe der geöffneten JSON-Einträge im Archiv beträgt jeweils 16 MiB. Es gelten höchstens 500 Einträge, 12.000 sichtbare Beiträge, 500 Anhangsverweise und 850 Beiträge je Zweig. ZIPs dürfen maximal 2.000 Einträge enthalten. Archive mit verschlüsselten Einträgen, symbolischen Links oder unerlaubten Pfaden werden abgewiesen. Es findet keine Extraktion auf das Dateisystem statt.

Die Vorschau speichert keine Arbeitskopie im Chatbob-Datenbestand. Eine fünf Minuten gültige Bestätigung bindet die Eingabebytes und die Sitzung. Der Browser überträgt die Datei zur Übernahme erneut. Der Server prüft die Berechtigungen und Zuordnungen erneut und speichert die Auswahl in einer Transaktion. Das Prüfprotokoll enthält Zählwerte. Bei Abbruch vor der Übernahme bleiben keine Einträge zurück.

```powershell
uv run python -m pytest -q tests/test_imports.py
npx.cmd playwright test --config tests/media/playwright.config.ts import.spec.ts
```

Die Tests verwenden synthetische Daten und temporäre Konten. Sie decken den Chatbob-Rundlauf, Beispielstrukturen beider Fremdformate, private Vorschau, Verzweigungen, Wiederholung, veränderte Dateien, entfallene Rechte und die mobile Bedienung ab. Abweichende Exportversionen einzelner Anbieter können Anpassungen erfordern.
