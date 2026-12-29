# Sprache, Diktat und Vorlesen

## Benutzung

1. Im Chat öffnet das Mikrofon das Diktat. Das Sprechsymbol startet ein Gespräch im aktiven Zweig. Beim Diktat bleibt der Text im Eingabefeld, bis du ihn selbst sendest. Der Lautsprecher unter einer Antwort liest sie ohne Mikrofon vor.
2. Ein Klick startet Diktat, Sprachchat oder Vorlesen. Die Ziele stehen am Sprachsymbol und unter **Einstellungen → Sprache**. Für eine Aufnahme kann der Browser die Mikrofonfreigabe verlangen. Chatbob prüft die gewählten Ziele und den Kontext vor der Übertragung. Ein zusätzliches Ziel, neue externe Quellen oder eine Aktion können weiterhin eine gesonderte Freigabe erfordern.
3. Im Sprachchat beendet eine Pause den Satz. Du kannst während einer Antwort dazwischenreden, die Ausgabe pausieren oder abschalten, das Mikrofon stummschalten und den Fokusmodus öffnen. Ohne bestätigte Echounterdrückung verwendet Chatbob beim gesprochenen Dialog die Sprechtaste. Halte sie mit Maus, Touch, Leertaste oder Enter gedrückt. Änderungen an Dateien müssen am Bildschirm bestätigt werden.
4. Unter **Einstellungen → Sprache** stehen Mikrofon, Stimme, Hörprobe, Tempo, Empfindlichkeit, Pause, Teilaufnahmen, Erkennungssprache und Sprechtaste bereit. Die Mikrofonwahl bleibt pro Konto in diesem Browser. Die Gerätekennung gelangt weder ins Profil noch in Exporte. Ohne Auswahl gilt der Systemstandard. Einige Browser zeigen weitere Geräte erst nach der ersten Freigabe an. Automatisch, Deutsch und Englisch lassen sich im Sprachbalken umschalten. Eine andere Stimme braucht eine passende Kennung des Ausgabedienstes.

[Desktop mit Arbeitsmappe](screens/desktop/voice.png) · [360 px breiter Bildschirm](screens/mobile/voice.png)

### Wenn die Aufnahme nicht startet

Drücke einmal auf **Diktieren** oder **Sprachchat**. Während der Browser die Freigabe prüft, zeigt die Fokusansicht „Warte auf Mikrofon“. Du kannst bereits auflegen. Eine nachträgliche Freigabe öffnet das Gespräch dann nicht wieder. Bei einem Fehler bleibt das Eingabefeld für Text nutzbar.

| Anzeige | Was hilft |
| --- | --- |
| HTTPS oder localhost erforderlich | Verwende die vertrauenswürdige HTTPS-Adresse deiner Installation. Eine unverschlüsselte LAN-Adresse wie `http://192.168.1.20` reicht für die Mikrofonfreigabe nicht aus. |
| Die Website-Richtlinie sperrt das Mikrofon | Öffne die Anwendung direkt im Browser. Bei eigener Installation prüfe, ob Reverse-Proxy oder Einbettung den Mikrofonzugriff verbieten. Belasse die Freigabe auf dem eigenen Ursprung. |
| Mikrofon gesperrt | Prüfe die Berechtigung dieser Website und den Mikrofonzugriff des Browsers in den Geräteeinstellungen. |
| Mikrofon belegt oder getrennt | Schließe andere Aufnahmeprogramme oder verbinde das Gerät wieder. Starte die Aufnahme erneut. |
| Gewähltes Mikrofon nicht verfügbar | **Einmal mit Standardmikrofon starten** verwendet für diese Sitzung den Systemstandard. Die gespeicherte Auswahl bleibt erhalten. Zum dauerhaften Ändern öffne **Einstellungen → Sprache**. |
| Audiomodul konnte nicht geladen werden | Prüfe die Auslieferung von `capture.js` über denselben Ursprung einschließlich eines möglichen Pfadpräfixes. |

Die Sprechtaste schaltet die Mikrofonspur nur für die Dauer des Drückens frei. Sehr kurze Tastendrücke unter 160 ms verwirft Chatbob. Bei Fokusverlust während des Drückens entfällt die noch offene Aufnahme. Beim Auflegen beendet Chatbob die Aufnahme. Ob der Browser die Websiteberechtigung speichert, hängt von den Browsereinstellungen ab.

### Wann sich das Mikrofon ausschaltet

Im Diktat, im klassischen Sprachchat und im direkten Echtzeitgespräch endet die Aufnahme nach zwei Minuten ohne Aktivität. Ein erkannter Satz, laufende Sprachausgabe oder eine bewusste Mikrofonbedienung setzt diese Frist zurück. Beginnt kurz vor Ablauf ein Satz, bleibt einmalig Zeit, ihn abzuschließen. Ohne erkannte Sprache kann ein weiteres Geräusch diese Frist nicht erneut verlängern.

Nach spätestens 20 Minuten endet eine durchgehende Aufnahme auch bei regelmäßiger Sprache. 20 Sekunden vor einer Abschaltung zeigt Chatbob die verbleibende Zeit. **Mehr Zeit** verlängert beide Fristen ausdrücklich. **Auflegen** beendet das Gespräch sofort. Zum Vorlesen einer Antwort wird kein Mikrofon geöffnet.

Die Kontrolle läuft im Browser und vergleicht Systemzeit und verstrichene Zeit. Wenn der Rechner oder der Browser vorübergehend keine Programme ausführt, kann die Anzeige verzögert sein. Nach Ablauf verwirft Chatbob ausstehende Berechtigungen und Transkripte. Ein bereits abgesendeter Textauftrag kann fertiglaufen. Die Rückkehr zur Seite startet keine neue Aufnahme.

### Aufgaben und Gedächtnis

Im klassischen Sprachchat öffnet „Prüfe jeden Freitag, ob sich die Quelle geändert hat, und melde dich nur bei Änderungen“ den persönlichen Zeitplan. Bei mehreren Anhängen nenne die gewünschte Datei oder wähle sie im Formular. „Verschiebe die Erinnerung an den Bericht auf morgen um halb zehn“ bereitet die Änderung des nächsten Termins vor. „Merk dir, dass ich montags frei habe“ führt zum persönlichen Gedächtnis.

Mit dem Öffnen dieser Formulare gibt Chatbob die Mikrofonspur und den Aufnahmeprozess frei. Nach dem Abbrechen bleibt das Mikrofon aus. Tippe auf **Weiter zuhören**, um im selben Kontext fortzufahren. Ein erkannter Satz allein speichert keinen Termin. Die [Aufgabenhilfe](TASKS.md) beschreibt die Vorschau, die Bezugsdatei und die Zeitberechnung. Beim Diktat kannst du den erkannten Satz zunächst im Eingabefeld ändern.

### Fokusansicht im klassischen Sprachchat

Der Sprachchat öffnet direkt die große Kugel. Bei geöffneten Dokumenten oder Anhängen startet er kompakt. Mit den Pfeilen wechselst du zwischen beiden Ansichten, ohne das Gespräch zu unterbrechen. Das Kreuz verkleinert die Ansicht. Zum Beenden drückst du auf den roten Hörer.

Die Kugel reagiert auf den Mikrofonpegel und auf den aktuellen Abschnitt der Sprachausgabe. Die Bewegung entsteht im Browser. Für die Visualisierung wird kein zusätzlicher Ton übertragen oder gespeichert. Wenn sich der Pegel nicht auslesen lässt, bleibt die Bewegung an den Gesprächszustand gekoppelt. Die Systemeinstellung „Bewegung reduzieren“ hält die Kugel an.

Die **Untertitel** zeigen den erkannten Satz oder den aktuellen Antwortabschnitt. Bei aktivierten Teilaufnahmen tragen Zwischenstände den Hinweis „vorläufig“. Erst das endgültige Ergebnis gelangt als Frage in den Chat.

**Verlauf** zeigt bis zu 30 eigene Frage-Antwort-Paare des aktuellen Sprachgesprächs im aktiven Chat-Zweig. Tippe auf einen Beitrag, um zur entsprechenden Nachricht im Chat zu springen. Beim Zurückscrollen hält die Liste deine Leseposition. „Zum neuesten Beitrag“ setzt das Mitlesen fort. Bei unterbrochenen Antworten lässt sich die ungefähre Wiedergabegrenze aufklappen. Nach dem Auflegen beginnt die nächste Sprachsitzung mit leerer Liste. Die regulären Nachrichten unterliegen weiterhin den Aufbewahrungsregeln des Chats. Die Fokusansicht legt keine zusätzliche Transkriptdatei an.

**Kontext** zeigt die gewählten Sprachdienste, das Chatmodell, den Aufnahmemodus und gegebenenfalls das geöffnete Dokument mit seiner aktuellen Auswahl. Chatbob vergleicht die Auswahl vor jeder Übertragung und erneut beim Eintreffen des Transkripts. Bei einem Zellwechsel bleiben noch ausstehende Aufnahmen im Browser. Ein bereits angefordertes Ergebnis wird verworfen. Die Zelladresse wird für diesen Vergleich im Browser gehalten. Nach einem Änderungsvorschlag bleibt das Mikrofon aus, bis du „Weiter zuhören“ wählst.

Im klassischen Sprachchat öffnet „Öffne die Datei Kosten“ eine eindeutig passende angehängte oder bereits geöffnete Datei. „Öffne einen Entwurf namens Prüfliste“ öffnet ein vorausgefülltes Formular für ein neues Dokument. Beide Befehle beenden die Aufnahme, bevor der Kontext wechselt. Sie übermitteln keine Chatfrage und speichern nichts. Bei einem Diktat bleiben diese Sätze normaler Eingabetext. Nur die endgültige Transkription kann einen solchen Befehl auslösen.

Unter einer unterbrochenen Antwort lässt sich aufklappen, was ungefähr abgespielt wurde und was nur als Text vorlag. Die Grenze ist eine Schätzung aus Laufzeit und Textlänge. Die [integrierte Messreihe](VOICE-CHECKS.md) trennt die lokale Pause der Ausgabe von der endgültigen Unterbrechung und dem Start der Erkennung.

### Eine Zelle per Sprache ändern

Öffne die Arbeitsmappe im privaten Chat mit einem Modell und markiere eine Zelle. Starte den klassischen Sprachchat und sage beispielsweise „Erhöhe die markierte Zelle um zehn Prozent“. Du kannst auch eine einzelne Adresse wie „Setze Zelle C drei auf 165“ nennen. Bei einer eindeutigen Adresse verwendet Chatbob das sichtbare Blatt. Für einzelne Buchstaben versteht es zusätzlich zu Ziffern deutsche und englische Zahlwörter von eins bis zwanzig.

Bei einer geänderten Auswahl während der Erkennung wiederhole den Auftrag. Vor dem Übernehmen prüfst du die vorgeschlagenen Werte. **Annehmen** und **Version speichern** sichern die Änderung. Ein gesprochenes „Ja“ genügt dafür nicht. In einem Test mit der Beispielmappe Kosten.xlsx stieg der Wert in C3 von 150 auf 165 und die Gesamtsumme von 3.300 auf 3.360. Die Tests verwenden eine simulierte Aufnahme und feste Erkennungstexte. Sie prüfen den Weg vom Transkript bis zur gespeicherten Datei. Die Erkennungsqualität deines Mikrofons und Sprachdienstes kann abweichen.

Auf dem lokalen Netzwerk benötigt der Browser für die Mikrofonfreigabe normalerweise eine vertrauenswürdige HTTPS-Adresse. Die direkte HTTP-Adresse des Unraid-Servers eignet sich für die Texteingabe.

## Eigener CPU-Sprachdienst

Das optionale Compose-Overlay ergänzt die Anwendung um einen von außen nicht veröffentlichten Container. Nur der App-Server und `voice` teilen das interne Netzwerk `speech`. Die Webanwendung und ein separat gewähltes Textmodell bleiben unabhängig. Dieser Dienst enthält ausschließlich Spracherkennung und Synthese.

```sh
docker compose -f compose.yaml -f deploy/voice/compose.yaml config --quiet
docker compose -f compose.yaml -f deploy/voice/compose.yaml up -d --build
docker compose -f compose.yaml -f deploy/voice/compose.yaml ps
```

Der Dienst besitzt selbst keine Anmeldung. Nie einen Port dafür im LAN oder Internet veröffentlichen. Er braucht keine persistenten Daten. Das Dateisystem ist schreibgeschützt, temporäre Daten liegen im begrenzten Arbeitsspeicher. Es gibt keine GPU-Abhängigkeit.

* In **Verwaltung → Verbindungen** bei Bedarf interne Ziele für Administratoren zulassen. Neue gemeinsame Verbindung mit Basis-URL `http://voice:8189/v1` anlegen. „Internes Netzwerkziel“ aktivieren, den internen Zugriff bestätigen und externe Weiterleitung ausgeschaltet lassen. Kein Schlüssel. Bei geänderter Container-IP die Adresse erneut überprüfen und speichern.
* In **Verwaltung → Dienste** die Verbindung für Spracherkennung mit Modell-ID `vosk-small` und für Sprachausgabe mit `espeak-ng` zuordnen. Als Stimme eignen sich `de`, `de+f3`, `de+m3`, `en-us`, `en-us+f3` und `en-us+m3`. `en` ist Englisch, `alloy` ein Alias für `de`. Diese IDs sind keine Chatmodelle.
* Für ein vollständig lokales Gespräch zusätzlich ein lokales Textmodell und „Nur lokal“ wählen. Beispielsweise kann ein getrennt betriebener, OpenAI-kompatibler Textserver Chatantworten liefern. Ein externer Synthesedienst bleibt im lokalen Modus gesperrt. Ist nur die Ausgabe gesperrt oder ausgefallen, funktioniert der Textdialog weiter.
* Für Mikrofonzugriff einen sicheren Browserkontext über HTTPS oder localhost verwenden. Eine HTTP-Adresse im LAN reicht nicht. Browser müssen [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet) unterstützen. Bei belegtem Gerät andere Aufnahmen beenden, bei blockiertem Zugriff die Website-Berechtigung überprüfen. Gerätelisten können vor der ersten Freigabe unvollständig sein.

### Bestandteile und Netzwerk

| Bestandteil | Zweck und Lizenz |
| --- | --- |
| Python 3.12 auf Debian Trixie | CPU-Dienst. Python 3.12 enthält den hier verwendeten PCM-Konverter. Ein Upgrade auf 3.13 oder neuer braucht einen Ersatz. |
| [Vosk 0.3.45](https://pypi.org/project/vosk/0.3.45/) | Lokale Erkennung, Apache-2.0. WAV wird intern auf [16 kHz, Mono, 16 Bit](https://alphacephei.com/vosk/install) umgerechnet. |
| [Vosk small DE und EN-US 0.15](https://alphacephei.com/vosk/models) | Zwei Apache-2.0-Modelle. Der Build lädt die Archive und prüft ihre SHA-256-Werte in [fetch_models.py](../deploy/voice/fetch_models.py). |
| [eSpeak NG](https://github.com/espeak-ng/espeak-ng) | Synthetische Sprachausgabe, GPL-3.0 oder neuer. [Aufruf](https://manpages.debian.org/trixie/espeak-ng/espeak-ng.1.en.html) über Klartext auf stdin. Getestet mit 1.52.0. |
| FastAPI, Uvicorn, python-multipart | HTTP-Adapter. Versionen, transitive Pakete und Hashes im [Lockfile](../deploy/voice/requirements.txt). |

Beim Build werden die Python- und Debian-Pakete, das Basisimage, PyPI-Dateien und Modellarchive von alphacephei.com benötigt. Der laufende Dienst verarbeitet Anfragen nacheinander. Er benötigt keine Internetverbindung. `GET /health` prüft die geladenen Modelle. `GET /v1/models` listet ihre Dienst-IDs. `POST /v1/audio/transcriptions` akzeptiert Multipart mit `model`, `file` und optional `language`. Die lokale Komponente akzeptiert nur Mono-PCM-WAV, 16 Bit, 8–96 kHz, maximal 240 Sekunden. `POST /v1/audio/speech` erwartet JSON mit `model`, `input`, `voice`, `speed` und `response_format=wav`.

### Vertraulichkeit, Abbruch und Grenzen

* Der Browser verarbeitet Audioblöcke von 20 ms, im Freisprechen mit höchstens 260 ms Vorlauf. Abtastraten über 48 kHz werden im Browser auf 48 kHz reduziert. Damit passt die vollständige Aufnahme von maximal 50 Sekunden in das Limit von 6 MiB. Am Limit erscheint der Text zur Prüfung im Eingabefeld. Die Sprechtaste übermittelt keine Blöcke vor dem Drücken.
* Zusätzliche Teilaufnahmen sind standardmäßig aus. Wer diese Option aktiviert, erhält nach gut drei Sekunden und danach in wachsenden Abständen vorläufige Transkriptionen. Dabei wird der bisherige Ausschnitt erneut übermittelt. Nur das endgültige Ergebnis gelangt als Frage in den Chat. Teilaufnahmen können separat berechnet werden.
* Chatbob verarbeitet Mikrofon-WAVs im Arbeitsspeicher und entfernt Zusatzdaten vor der Weitergabe. Sie werden weder als Datei noch als Chatnachricht gespeichert. Ein bewusst hochgeladener Audioclip ist dagegen eine normale Datei. Seine Transkription aktualisiert die Suchdaten dieser Version. Diktattext unterliegt der Entwurfsspeicherung, versendeter Text dem Chatverlauf und ein temporärer Chat seiner eigenen Ablaufzeit. Externe Dienste haben eigene Speicher- und Abrechnungsregeln.
* Anfragen enthalten das bestätigte Ziel, die Verbindungsrevision, das Dienstmodell und die betroffenen Ressourcen. Der Server prüft Berechtigung und lokale Bindung vor der Weitergabe, während des Wartens und vor Rückgabe. Pro Host serialisiert der Server die Aufrufe. Bei gemeinsamem Host kann die erste Synthese deshalb bis zum Ende eines laufenden Chatstreams warten. Bei getrennten Zielen startet sie schon mit dem ersten passenden Satz.
* Ein Stopp beendet die Wiedergabe lokal, verwirft vorgemerkte Abschnitte und bricht laufende Anfragen ab. Bei einem Sprachturn erhält der betroffene Beitrag eine Schätzung der bereits abgespielten Zeichen. Das ist keine Messung des tatsächlich Gehörten. Bereits versandte Aufträge können extern weiterlaufen. Satzweise Ausgabe überspringt erkannte Codeblöcke, URLs und Tabellen. Mikrofon- und Aufnahmefehler lassen die Texteingabe verfügbar.
* Chatwechsel, Abmeldung, Verlassen der Seite, Ausblenden des Chats und Verbindungsabbruch schließen den Audiokontext und [stoppen die Aufnahme](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/stop). Eine verspätete Berechtigung wird verworfen. Wiederverbinden startet keine Aufnahme. Im schmalen Layout beendet der Wechsel zur alleinigen Dokumentansicht den Sprachchat. Am Desktop lassen sich Dokument und Sprachbalken parallel nutzen.
* Die Erkennung nutzt einen Pegelschwellwert und die Echounterdrückung des Browsers. Bei starker Rückkopplung, Dialekt oder Lärm Headset oder Sprechtaste verwenden. Die automatische Sprachwahl vergleicht die Wortkonfidenz über die abgedeckte Sprechzeit der beiden verfügbaren Modelle. Bei fast gleichen Ergebnissen ziehen wir häufige Funktionswörter beider Sprachen hinzu. Mischsprache, Akzente, Namen und Fachbegriffe bleiben fehleranfällig.
* [Direkte Echtzeitgespräche über WebSocket](REALTIME.md) lassen sich unabhängig vom hier beschriebenen Sprachdienst aktivieren. Sie verwenden eine eigene serverseitige Verbindung pro Gesprächsrunde.
* Minutenkontingente berücksichtigen die tatsächliche Mikrofonlaufzeit pro Aufruf und Schätzungen für Sprachausgabe. Ist ein Minutenlimit aktiv, müssen auch hochgeladene Audiodateien als prüfbares PCM-WAV vorliegen. Ein hartes Kostenlimit blockiert Anfragen mit unbekanntem Preis.

## Prüfprotokoll

Die [ergänzende Abnahme für Sprache und Aufgaben](VOICE-CHECKS.md#sprache-und-aufgaben) prüft das tatsächliche Ende der Mikrofonspur, verspätete Freigaben, abgeschlossene Transkripte und den manuellen Neustart. Für die damalige integrierte Laufzeitmessung mit lokalem Sprachcontainer gelten die folgenden Zahlen.

Am 29.12.2026 bestanden 27 Chromium-Prüfungen zur klassischen Sprachsteuerung, acht zum [direkten Sprachkanal](REALTIME.md) und sieben [integrierte Fälle](VOICE-CHECKS.md). Die neue Mikrofonprüfung simuliert unsicheres HTTP, eine sperrende Website-Richtlinie, fehlende Browserfunktionen, ein belegtes Gerät, einen veralteten Geräteeintrag, eine späte Freigabe und ein getrenntes Mikrofon. Beim Diktat erschien der vorläufige Text zuerst im Sprachbalken. Nur die endgültige Fassung gelangte in den Entwurf. Eine absichtlich verspätete Zwischenfassung erzeugte keine zweite Chatfrage.

Im Test der Bildvorschau wurden Kamera und Bildschirm durch künstlich erzeugte Videospuren ersetzt. Während des Vorschaudialogs blieb die Sprachspur deaktiviert. Nach dem Schließen des Kameradialogs lief sie in der gleichen Sitzung weiter. Nach dem Auflegen während der Bildschirmvorschau blieb sie beendet. Es erfolgte weder eine Bildübertragung noch eine Transkription.

Die 36 Unit-Tests umfassen Frequenzen von 8 bis 192 kHz. Die API-Prüfungen für klassische und direkte Sprache bestanden in 14 Fällen. Der optionale Test mit veröffentlichtem Loopback-Port war deaktiviert. Die integrierte Reihe nutzte stattdessen einen Sprachcontainer ohne Netzwerk. Der reine Browser-Steuertest mit 20 künstlichen Signalen erreichte p95 von 0,3 ms zwischen erkannter Unterbrechung und Pausieren und 160,9 ms ab dem Aktivieren der Signalquelle. Die Messung bis zur Stille mit lokal erzeugten gesprochenen Rückfragen ergab [p95 von 182,7 ms](VOICE-CHECKS.md#wiederholung-am-29122026).

```sh
uv run --offline --frozen python -m pytest -q tests/test_voice.py tests/test_realtime.py
npx vitest run web/microphone.test.ts web/audioGate.test.ts web/realtimeAudio.test.ts web/VoiceFocus.test.ts web/voiceCommands.test.ts
npx playwright test --config tests/voice/playwright.config.ts
npx playwright test --config tests/voice/realtime.config.ts
```

### Frühere Prüfungen

Für 0.6.1 prüfen die Chromium-Tests zusätzlich das Öffnen, Verkleinern und Wiederherstellen der Kugel, die Änderung der gerenderten Bildpunkte und den Wechsel zu reduzierter Bewegung während des Gesprächs. Ein weiterer Test aktiviert die [persönliche Automatik](MEMORY-CHECKS.md), lässt eine Vorliebe aus einer simulierten Spracherkennung übernehmen und entfernt sie wieder. Für die automatisierten Abläufe wird kein echtes Mikrofon benötigt.

Für 0.6.0 liefen alle 18 Prüfungen der klassischen Sprachsteuerung in Chromium mit simuliertem Mikrofon. Der Test für die geänderte Auswahl blockierte den Modellaufruf. Die Prüfungen für Aufgabe und Gedächtnis öffneten den passenden Dialog und pausierten die Aufnahme. Im Fokusmodus blieben die Aktionen auf 340 × 670 und 667 × 375 Pixeln erreichbar. Der Verlauf der ersten Sitzung fehlte wie vorgesehen nach erneutem Start. Reproduzierbar mit `npx playwright test --config tests/voice/playwright.config.ts` bei installiertem Chromium und ohne `CHATBOB_LOCAL_VOICE_TEST`.

Die folgenden Befehle arbeiten mit eigenen temporären Konten. Der Browser verwendet ausschließlich künstliche MediaStreams und stumme Wiedergabe. Die Standardläufe brauchen keinen externen Anbieter.

```sh
uv run python -m pytest -q tests/test_voice.py
npx vitest run web/audioGate.test.ts
npx playwright test --config tests/voice/playwright.config.ts
```

Offline-Probe mit PowerShell in einem Container ohne Netzwerkzugang. Vor der Probe warten, bis der Dienst „Application startup complete“ meldet.

```powershell
docker build -t chatbob-voice:check deploy/voice
docker run --rm -d --name chatbob-voice-offline --network none --read-only --cap-drop ALL --security-opt=no-new-privileges --tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m --cpus=2 --memory=1500m --pids-limit=96 -e OMP_NUM_THREADS=1 -e OPENBLAS_NUM_THREADS=1 chatbob-voice:check
docker logs chatbob-voice-offline
Get-Content tests/voice/offline_probe.py -Raw -Encoding utf8 | docker exec -i chatbob-voice-offline python -
docker stats --no-stream chatbob-voice-offline
docker stop chatbob-voice-offline
```

Für den getrennten Integrationstest ist ausschließlich die feste Loopback-Adresse freizugeben. Diesen isolierten Testcontainer nach der Prüfung stoppen.

```powershell
docker run --rm -d --name chatbob-voice-localtest -p 127.0.0.1:18639:8189 chatbob-voice:check
docker logs chatbob-voice-localtest
uv run python -m tests.voice.generate_sample
$env:CHATBOB_LOCAL_VOICE_TEST='1'
uv run python -m pytest -q tests/test_voice.py
npx playwright test --config tests/voice/playwright.config.ts --grep-invert "Synthetic timing"
Remove-Item Env:\CHATBOB_LOCAL_VOICE_TEST
docker stop chatbob-voice-localtest
```

Nach dem Start des Loopback-Containers erzeugt `uv run python -m tests.voice.generate_sample` die optionale WAV für `tests/test_live.py::test_live_preset_de` unter `.local/voice-build/heute-ist-ein-schoener-tag.wav`. Der Text lautet „Heute ist ein schöner Tag.“ Das Skript spricht ausschließlich mit `127.0.0.1:18639`, benutzt kein physisches Mikrofon und ruft keinen Live-Test auf. Die Aufnahme bleibt außerhalb der Versionsverwaltung. Eine abweichende vorhandene Datei wird nicht überschrieben.

Messung am 28.12.2026 unter Windows mit Docker Engine 29.8.0, Linux x86-64, Python 3.12.16 und einer Begrenzung auf zwei virtuelle Kerne und 1,465 GiB RAM. Der Container erhielt keine GPU. Das Image belegte laut Docker 578.515.205 Byte, die entpackten Sprachmodelle rund 159 MiB. Nach Erwärmung lagen rund 374 MiB im Leerlauf an. Der cgroup-Spitzenwert lag in den Läufen bei 406–433 MiB. Während der Erkennung wurden stichprobenartig bis 100,73 % eines CPU-Kerns gemessen.

| Synthetische Eingabe | Erkanntes Ergebnis aus der Offline-Probe |
| --- | --- |
| Heute ist ein schöner Tag. | Autowahl Deutsch, „heute ist ein schöner tag“ |
| Today is a beautiful day. | Autowahl Englisch, „the day is a beautiful day“ |
| Mia prüft am Freitag um acht Uhr den Bericht für 150 Euro. | Freitag, acht Uhr und Bericht erkannt. Name und Verb fehlerhaft. „einen hundertfünfzig euro“ |
| Servus, wie geht’s euch in München? | „der muss wie gehts euch in münchen“ |
| Der Server für die IT kostet 300 Euro. | Zahlwort und Euro erkannt. Server und Abkürzung nicht zuverlässig. |

Sieben lokal mit eSpeak NG erzeugte Sätze, 1,77–5,15 s pro Clip. Nach der Korrektur der Sprachwahl bestanden drei aufeinanderfolgende Durchläufe. In allen 21 Aufrufen lag die Synthese bei 11–108 ms, die Erkennung bei 458–2.157 ms einschließlich der lokalen HTTP-Aufrufe. Das ist ein Funktionstest mit einer künstlichen Stimme, keine belastbare Fehlerrate für menschliche Sprache. Mit dem echten Sprachcontainer bestanden sechs API- und fünf Browserprüfungen einschließlich Diktat, Vorlesen und einer Rückfrage zur selben XLSX-Datei im selben Zweig. Die Chatantwort stammt jeweils aus dem synthetischen Testdienst.

Im Standardlauf bestanden zehn Unit- und dreizehn Chromium-Tests. Für T15 wurden in Headless Chromium 161.0.8219.4 unter Windows 20 laufende Wiedergaben mit einem künstlichen Signal unterbrochen. Gemessen wurde mit `performance.now()` vom Erkennen des Spracheinsatzes im Browser bis zur bestätigten Pause des Audioelements. Die 19. von 20 aufsteigend sortierten Messungen ergab **p95 0,4 ms**, das Maximum 0,5 ms. Vom Einschalten der künstlichen Quelle einschließlich Erkennungszeit lagen **p95 bei 193,9 ms**. Die Messung prüft die lokale Steuerung und verworfene Folgeabschnitte. Sie enthält weder Lautsprecherlatenz noch Raumakustik oder die Zeit für die Erzeugung einer Modellantwort. Echtes Mikrofon, akustisches Mithören und mobile Hardware wurden nicht verwendet. T16 prüft Ablehnung, ausgefallene Dienste, Abbruch, ausbleibende automatische Wiederaufnahme und anschließende Texteingabe.
