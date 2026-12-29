# Direktes Echtzeitgespräch

Ein Klick auf das Echtzeitsymbol startet den Sprachbalken im aktiven Chat. Der Browser kann nach der Mikrofonfreigabe fragen. Die Anwendung prüft Ziel, Berechtigungen und Kontext automatisch, bevor die Aufnahme startet. Das Mikrofon hört lokal auf den nächsten Spracheinsatz. Erst dann baut der Server eine Verbindung zum konfigurierten Dienst auf.

[Desktop](screens/desktop/realtime.png) · [Mobil mit Sprechtaste](screens/mobile/realtime.png) · [Sprachchat mit getrennter Erkennung und Synthese](VOICE.md)

Wenn das gespeicherte Mikrofon fehlt, kannst du einmal mit dem Systemstandard starten. Die Auswahl für den nächsten Anruf bleibt erhalten. Für HTTPS, Berechtigungen und Gerätefehler gilt die [Mikrofonhilfe](VOICE.md#wenn-die-aufnahme-nicht-startet).

## Einrichtung

1. Eine gemeinsame OpenAI-kompatible Verbindung für Chat mit passender Basisadresse, beispielsweise `https://audio.example.invalid/v1`, einrichten. Erforderliche Zugangsdaten gehören ausschließlich in den serverseitigen Tresor. Der Anbieter muss die Realtime-WebSocket-Schnittstelle unterstützen. Eine Chat- oder Transkriptions-API allein genügt dafür nicht.
2. Unter **Verwaltung → Dienste → Echtzeit** die Verbindung, das Audiomodell, die Modell-ID für die Transkription und die Stimme wählen. Bei einer Modell-Positivliste müssen beide IDs zulässig sein. Bei Kostenlimits eine verlässliche Obergrenze in Euro für eine Gesprächsrunde einschließlich Aufnahme und Antwort eintragen. Ohne Preis blockiert das Kostenlimit den Aufruf.
3. Das Konto benötigt die Rechte für Chat und Sprache sowie Zugriff auf die Verbindung. Das Echtzeitmodell ist unabhängig vom normalen Chatmodell und den separaten Diensten für Spracherkennung und Sprachausgabe. Bei vorhandener regulärer Spracherkennung startet die primäre Sprachschaltfläche den klassischen Sprachchat.
4. Über HTTPS oder localhost öffnen. Reverse-Proxys müssen das WebSocket-Upgrade bis zum Pfad `/api/voice/realtime` einschließlich eines etwaigen Installationspräfixes durchreichen. `CHATBOB_ORIGIN` entspricht dem öffentlichen Ursprung mit Schema und gegebenenfalls Port, ohne Pfad.
5. Unter **Einstellungen → Sprache** lassen sich Gerät, Deutsch, Englisch oder automatische Erkennung, Empfindlichkeit, Pause bis zum Satzende und Sprechtaste wählen. Der Browser speichert die Geräteauswahl nur für das aktuelle Konto auf diesem Gerät. Die Stimme des direkten Dienstes wird in der Verwaltung festgelegt.

## Gespräch und Unterbrechen

Der Sprachbalken zeigt Dienst, Zieltyp, Kostenobergrenze, Kontingentwarnungen, Eingangspegel sowie korrigierbare Teiltranskripte der Frage und der Antwort. Die Transkriptteile kommen aus demselben Datenstrom. Der Schalter für zusätzliche Teilaufnahmen in der klassischen Erkennung hat hier keine Auswirkung.

Bei fehlender Echounterdrückung startet die Sprechtaste. Zum Sprechen gedrückt halten, auch mit Leertaste oder Enter. Während der Wiedergabe stoppt der nächste erkannte Spracheinsatz alle geplanten Audioblöcke. Der Server beendet eine laufende Antwort und teilt dem Dienst, soweit der Kanal noch offen ist, die bisherige Abspielposition mit. Währenddessen bleibt die nächste Aufnahme lokal gepuffert. Stummgeschalteter Ton lässt das Transkript weiterlaufen.

**Mikrofon stumm** deaktiviert die Eingabespur. Hat eine fertige Aufnahme noch keine Verbindungsfreigabe, wird sie verworfen. Weder eine verspätete Freigabe noch das anschließende Einschalten löst ihren Versand aus. Während einer laufenden Echtzeitübertragung können bereits gesendete Audioblöcke beim Dienst angekommen sein. **Ton ausschalten** betrifft nur die Ausgabe.

Erst die endgültige Eingabetranskription und die zugehörige Antwort erzeugen ein Nachrichtenpaar im aktiven Zweig. Bei einem Abbruch nach der erkannten Frage kann eine Teilantwort als unterbrochen erscheinen. Die im Browser abgespielte Zeit ist eine Schätzung, die tatsächliche Hörbarkeit am Gerät lässt sich daraus nicht ableiten. Unterbrochene Antworten werden bei späteren Kontexten ausgelassen. Ohne endgültig erkannte Frage bleibt der Chat unverändert.

## Datenschutz und Grenzen

* Der Dienst erhält pro Runde die Mikrofonaufnahme, den erlaubten Zweig und gewählte Textquellen. Die Freigabe endet beim Auflegen, Ausblenden der Seite, Abmelden, Wechsel des Chats oder Verbindungsverlust. Die reguläre Autorisierung wird pro Beitrag neu ermittelt. Es gibt keinen automatischen Wiederanlauf. Dauerhafte und temporäre Chats folgen ihren jeweiligen Speicherregeln.
* Vor dem Versand bindet ein Einmalticket die Sitzung an Dienst, Verbindungsversion und Kontext. Es gilt höchstens drei Minuten und wird im ersten WebSocket-Datenpaket übertragen. Login-Cookies und Anbieterschlüssel gehen jeweils nur an ihr vorgesehenes Ziel. Der Browser erhält keine providerseitigen Rohereignisse. Audiodaten bleiben bei Chatbob im Arbeitsspeicher. Für externe Anbieter gelten deren Aufbewahrungsregeln.
* Pro Host gibt es im unterstützten Einzelprozessbetrieb genau eine aktive Anbieteranfrage. Ein Gesprächsbeitrag hält den Platz bis zum Ende der Modellübertragung oder zum Abbruch. Lokale Wiedergabe und Sprechpausen blockieren den Platz anschließend nicht. Pro Browsersitzung läuft höchstens eine aktive Echtzeitrunde.
* Die lokale Spracherkennung im Browser erkennt nur den Spracheinsatz und die Pause. Die tatsächliche Transkription erfolgt beim gewählten Echtzeitdienst. Die Eingabe ist auf 50 Sekunden begrenzt, die Ausgabe auf 70 Sekunden und 512 Ausgabetokens. Der Kontext umfasst höchstens 100 Nachrichten und eine konservative Eingabeschätzung von 24.000 Tokens. Verbrauch und Kosten werden vor der Verbindung reserviert.
* Ohne WebRTC verwendet Chatbob beidseitig WebSockets mit einkanaligem PCM, 16 Bit, 24 kHz. Der Browser sendet Blöcke von 20 ms. Für jede Runde entsteht eine neue Verbindung zum Anbieter. Das verursacht zusätzliche Anlaufzeit und kann bei langen Verläufen den berechneten Eingabeverbrauch erhöhen.
* Der direkte Kanal führt keine Werkzeuge aus, öffnet keine externen Seiten und lädt keine persönlichen Erinnerungen. Für Aktionen, feste Assistentenmodelle, interaktive Dateiänderungen oder Webrecherche den klassischen Sprachchat verwenden. Lange Dokumente werden vor dem ersten gesprochenen Wort vorbereitet. Ein ausgewählter Dokumentabschnitt hilft, den richtigen Kontext mitzugeben.

## Kompatibilität und Tests

Der Adapter folgt der [Realtime-WebSocket-Schnittstelle](https://developers.openai.com/api/docs/guides/voice-websockets?voice-api=realtime), der [Ereignisabfolge für Gespräche](https://developers.openai.com/api/docs/guides/realtime-conversations) und den [Ereignissen der Transkription](https://developers.openai.com/api/docs/guides/realtime-transcription). Er konfiguriert die Sitzung ohne Werkzeuge und mit manueller Satzgrenze. Nach den Eingabeblöcken folgen `input_audio_buffer.commit` und `response.create`. Unterbrechungen nutzen bei laufender Antwort `response.cancel` und nach Möglichkeit `conversation.item.truncate`.

```sh
uv run python -m pytest -q tests/test_realtime.py
npx vitest run web/realtimeAudio.test.ts
npx playwright test --config tests/voice/realtime.config.ts
```

Am 29.12.2026 bestanden neun API-Fälle, drei Audiotests und acht Chromium-Szenarien. Die Tests verwenden ausschließlich die lokale Protokollgegenstelle auf einer dynamischen Loopback-Adresse, künstliche Mikrofonblöcke und stumme Wiedergabe. Die App des Browsertests läuft auf 18837 und 18838. Geprüft sind unter anderem Einmaltickets, Quellrechte, Origin, Pfadpräfix, Kontosperren, externe Zielsperre im lokalen Modus, Preisgrenzen, Abbruch, unterdrückte Altantworten, nicht angezeigte Schlüssel, zwei aufeinanderfolgende Beiträge und die gemeinsame Warteschlange mit HTTP. Ein realer Echtzeitanbieter und physische Audiogeräte wurden für diese Tests nicht verwendet.

Zwei neue Gegenproben betreffen den Mikrofonzugriff. Wenn die Gerätekennung nicht mehr existiert, startet der Wechsel zum Systemstandard nur durch den ausdrücklich dafür vorgesehenen Knopf. Im zweiten Fall blockiert der Test eine neue Freigabe, bis der Satz fertig aufgenommen ist. Nach Stummschalten und verspäteter Freigabe entsteht auch beim späteren Einschalten weder eine zweite Verbindung noch ein zusätzliches Audiopaket.
