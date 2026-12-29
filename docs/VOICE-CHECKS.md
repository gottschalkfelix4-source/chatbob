# Gemeinsame Browserprüfung für Sprachchat und Kontowechsel

Die [Playwright-Fälle](../tests/voice/checks.spec.ts) verbinden Datei- und Sprachverarbeitung, Unterbrechung und Kontowechsel in der React-Anwendung über einen eigenen Vite-Testserver. Der Aufbau verwendet Headless Chromium unter Windows bei einer Bildschirmgröße von 1512 × 960.

| Fall | Geprüftes Verhalten |
| --- | --- |
| T03 | Bei unbekannter Bildfähigkeit stoppt „Bild ohne OCR“ eine Textanfrage mit `Beleg.png` und `Kosten.xlsx` vor dem ersten Modellaufruf. Nach „Text erkennen (OCR)“ erscheint der Belegwert 2400 Euro. Der Sprachchat startet mit einem Klick. Der Textadapter erhält das Transkript, den Belegtext, `Planung!C3`, `Planung!D5` und die Summe 3300. Alle Nachrichteninhalte sind Text. Das Protokoll enthält weder ein Bildfeld noch Bilddaten. |
| T15 | Die zweite synthetische Frage unterbricht die über sieben Sekunden lange erste Antwort. Der Browser pausiert das Audioelement, entfernt seine Quelle und misst an diesem Ausgang den Pegel null. Auch während der nächsten Wiedergabe bleibt der erste Ausgang stumm. Die Folgefrage verwendet die vorherige Antwort als Elternknoten, denselben Chat, dieselbe Modell-ID und dieselbe Version der geöffneten Arbeitsmappe. |
| T06 | A legt einen privaten Verlauf an, startet unmittelbar einen neuen Chat und speichert einen Entwurf. Die Abmeldung erfolgt aus einem temporären Chat mit sichtbarer XLSX-Vorschau, laufender Aufnahme und messbarer Wiedergabe. Bereits beim Absenden der Abmeldung ist die Spur beendet und die Audioquelle entfernt. B sieht weder Entwurf noch Verlauf, Vorschau, Aufgaben oder Benachrichtigungen von A. Direkte Abrufe von As Chat und Dateiansicht scheitern. B speichert einen eigenen Entwurf. Nach dem Wechsel zurück zu A steht As ursprünglicher Entwurf wieder bereit. Mikrofon und Wiedergabe bleiben aus. |
| T16 | Bei verweigerter Mikrofonfreigabe erscheint ein Hinweis für die Website-Einstellungen. Nach Auflegen wird eine verspätet gelieferte Spur sofort geschlossen. Eine simulierte HTTP-503-Antwort bei der Erkennung beendet die Aufnahme ohne Modellaufruf. Fällt die Ausgabe aus, bleibt der Antworttext sichtbar. Nach beiden Fehlern wird die nächste getippte Frage genau einmal beantwortet. |

## Benachrichtigungen bei der Abmeldung

Der Test verwendet eine temporäre Browserregistrierung des [Service Workers](../public/task-worker.js). Der Server erzeugt und verschlüsselt die Prüf- und Zustellnachrichten. Eine lokale Gegenstelle entschlüsselt nur die Testpakete und übergibt sie dem Worker. Der Browser fragt die reale Testanwendung nach Freigabe und Empfangsbestätigung. [Ein Simulator](../tests/voice/checks_worker.js) ersetzt die Betriebssystemanzeige und den Transport über einen Push-Anbieter.

Die Abmeldung schließt zwei bereits sichtbare Hinweise der Sitzung. Zwei simulierte fremde Hinweise bleiben geöffnet. Einer gehört zu einer anderen Instanz auf demselben Ursprung, der andere zu einer anderen Sitzung. Ein weiterer Hinweis wird vor der Abmeldung genehmigt und erst nach Bs Anmeldung angezeigt. Weil die Bestätigung der abgemeldeten Sitzung fehlschlägt, schließt der Worker ihn wieder. Eine zuvor nicht genehmigte, verspätete Nachricht bleibt sowohl bei B als auch nach erneuter Anmeldung von A unsichtbar.

Das Szenario deckte auch einen Entwurfsverlust auf. Der bisherige Zeitfilter nach dem Senden unterdrückte die erste Speicherung, wenn man sofort wieder „Neuer Chat“ wählte. Jetzt wird nur der übermittelte Entwurf verworfen. Der Test wartet auf die bestätigte Speicherung des neuen Texts.

## Messung und Grenzen

- [eSpeak NG und Vosk](VOICE.md) laufen lokal. Der Test erzeugt „Wie hoch ist der Betrag?“ und „Wie hoch ist der Preis?“ mit eSpeak NG. Im Browser speist ein virtueller Audiostream den normalen Aufnahmepfad. Das Mikrofon des Rechners wird nie geöffnet. Der Browser ist stummgeschaltet. Web Audio misst dekodierte PCM-Daten an einer virtuellen Senke ohne Lautsprecheranschluss.
- Der [Test-Worklet](../tests/voice/checks-meter.js) markiert den ersten Eingangssample ab einem absoluten Pegel von 0,001 (−60 dBFS). Er beobachtet den Ausgang nach der Pause mindestens 100 ms lang und prüft, dass in den letzten 50 ms alle Samples null sind. Die Zeit bis zur Stille kann frühestens mit der Pause enden. Web Audio und die Browseruhr laufen in unterschiedlichen Takten, dadurch bleibt eine Messunsicherheit im Millisekundenbereich. Ein Hörtest mit physischem Mikrofon, Echo und tatsächlichem Lautsprecher bleibt offen.
- Das kleine Vosk-Modell erkannte die Schlüsselwörter „Betrag“ und „Preis“. Beim zweiten Satz traten unterschiedliche Wortfehler auf. Der Test prüft die unveränderte Weitergabe des jeweiligen Transkripts. Die Erkennungsqualität im Alltag lässt sich daraus nicht ableiten.
- Tesseract liest das synthetische PNG über den [isolierten OCR-Worker](../tests/document_checks_worker.py). Der [Textadapter](../tests/voice/checks_gateway.py) prüft die übergebenen Werte und erzeugt deterministische Antworten. Pro Sprachfrage werden nacheinander genau eine Transkription, eine Chatantwort und eine Sprachausgabe angefordert. Die gemessene höchste Zahl gleichzeitiger Modellanfragen betrug eins.
- Ein externer KI-Anbieter, eine native Push-Zustellung, ein echtes Betriebssystembanner und mobile Berechtigungsdialoge sind hier nicht beteiligt.

### T15 im vollständigen Sprachweg

Im ursprünglichen Lauf dauerte es vom Start der zweiten Testaufnahme bis zur Pause 395 ms. Die dekodierte Aufnahme beginnt mit etwa 13 ms Stille. Auf das erste „Wie“ folgt beim Wort „hoch“ eine kurze Passage unterhalb der Ansprechschwelle. Die 140 ms für die bestätigte Unterbrechung zählten dadurch erst bei der zweiten Silbe vollständig.

Der Sprachchat kann die Wiedergabe nun schon im Browser vorläufig anhalten. Die Auswertung nutzt ausschließlich den vorhandenen Vorlauf. Die Schwellen für das tatsächliche Aufnehmen und Senden eines Satzes bleiben gleich. Ohne Bestätigung läuft dieselbe Antwort nach 420 ms Ruhe weiter, spätestens nach 940 ms. Auflegen, manuelles Pausieren und Abbruch haben Vorrang. Ein bestätigter Einsatz verwirft die Ausgabe samt Warteschlange.

Die folgende Vergleichsreihe entstand während der Optimierung vor der Verfeinerung für unterschiedliche Satzanfänge. Jede Runde verwendete lokale Erkennung und Synthese, eine über sieben Sekunden lange Antwort sowie die Rückfrage „Wie hoch ist der Preis?“. Lautstärkefaktoren zwischen 0,85 und 1,05 sowie Startversätze zwischen 0 und 19 ms variierten die Eingabe. Gemessen wurde bei 96 kHz. Die Tabellenwerte sind Millisekunden, p95 ist der aufgerundete Rang der sortierten Messungen.

| Vom Eingangssignal bis zum stillen Ausgang | Anzahl | Median | p95 | Maximum |
|---|---:|---:|---:|---:|
| Vorher, Schwelle 0,020 | 5 | 384,9 | 392,6 | 392,6 |
| Mit lokaler Pause, Schwelle 0,020 | 20 | 145,3 | 157,1 | 159,3 |
| Mit lokaler Pause, Standard 0,028 | 20 | 150,4 | 169,9 | 172,5 |

Beim Standardprofil betrug p95 bis zum ersten Eingangsblock 45,9 ms, von diesem Block bis zur Pause 121,2 ms und vom Pausieren bis zum leeren Audiopuffer 11,0 ms. Die jeweiligen Perzentile lassen sich nicht addieren. Die endgültige Verwerfung der alten Quelle erfolgte bei p95 405,9 ms. [Laufzeiten der Sprachdienste](VOICE.md) werden getrennt erfasst.

Als Gegenproben speist der Browser Klicks, kurze Rausch- und Tonfolgen, ein Brummen und eine um rund 26 dB gedämpfte Kopie der Antwort ein. Sie sollen keine Pause auslösen. Eine einzelne kurze Sprachsilbe darf nur lokal pausieren. Die Tests prüfen, dass dabei weder eine neue Nachricht noch eine Transkription oder eine Abspielmarkierung verschickt wird. Reale Raumakustik, leise Sprache und abweichende Satzanfänge können andere Latenzen ergeben.

Im anschließenden Einzellauf mit dem verfeinerten Verfahren lagen zwischen Signal und Stille 155 ms. Die Ausgabe blieb während der Störgeräusche aktiv. Nach einem simulierten TTS-Ausfall nahm das gleiche Gespräch die nächste gesprochene Frage entgegen und zeigte die Antwort als Text. Ein gesonderter Test mit vorgegebenen Erkennungsergebnissen prüft die Korrektur des Diktats und die Befehle für Datei und Entwurf. Er überprüft die Steuerung unabhängig von der Erkennungsqualität.

### Wiederholung am 29.12.2026

Nach der Anpassung für hohe Abtastraten lief die integrierte Reihe mit Standardempfindlichkeit und 20 Unterbrechungen erneut. Jede neue Frage verwendete dasselbe Textmodell, denselben Chat, den passenden Vorgänger und die identische Version von Kosten.xlsx. Die 21 Durchläufe aus Erkennung, Textantwort und Synthese liefen mit maximal einer gleichzeitigen Anfrage. Der erste Versuch endete nach drei Fragen wegen eines nicht mehr erreichbaren lokalen Vite-Testservers. Die Tabelle enthält ausschließlich den vollständig wiederholten Lauf.

| Zeitspanne in ms | Anzahl | Median | p95 | Maximum |
|---|---:|---:|---:|---:|
| Erstes Eingangssignal bis zum ersten Aufnahmepaket | 20 | 51,9 | 70,5 | 72,8 |
| Erstes Aufnahmepaket bis zum Pausieren | 20 | 109,8 | 131,0 | 131,7 |
| Pausieren bis zur Stille am Audioausgang | 20 | 5,4 | 8,6 | 13,1 |
| Erstes Eingangssignal bis zur Stille am Audioausgang | 20 | 167,7 | 182,7 | 201,8 |
| Erstes Eingangssignal bis zum Entfernen der alten Quelle | 20 | 412,8 | 429,9 | 432,2 |
| Vosk einschließlich isoliertem Containerstart | 21 | 2237,4 | 2742,4 | 3016,9 |
| eSpeak NG einschließlich isoliertem Containerstart | 21 | 849,8 | 1110,0 | 1242,6 |

Die lokale Pause hält den Ausgang bis zur bestätigten Unterbrechung stumm. Nach der Bestätigung wurde in keinem der 20 Fälle die alte Quelle wieder abgespielt. Das Ziel von 300 ms gilt für das Stoppen der hörbaren Ausgabe. Die letzten beiden Zeilen zeigen die unabhängigen Laufzeiten der Sprachdienste mit einem neuen Container für jeden Aufruf. Der Textadapter ist eine Testgegenstelle. Es gab keine physischen Audiogeräte und keine Messung der Laufzeit eines echten Chatmodells.

## 0.8.0 · Unterbrechung der Sprachausgabe

Am 29.12.2026 lief T03/T15 unter Windows mit Headless Chromium, dem Standardprofil und 20 Wiederholungen. Die synthetische Rückfrage war in jedem Zyklus dieselbe. Das Testverfahren mit virtuellem Eingang und gemessenem PCM-Ausgang ist oben beschrieben. Parallel liefen Teile der separaten Browser- und Serverprüfung. Alle Werte sind Millisekunden. Der Test startet für jede lokale Erkennung und Ausgabe einen isolierten Container und sendet keine Aufnahme an ein externes Modell.

| Messpunkt | Anzahl | Median | p95 | Maximum |
| --- | ---: | ---: | ---: | ---: |
| Eingangssignal bis zum Pausieren | 20 | 130,1 | 138,7 | 140,6 |
| Pause bis zur Stille | 20 | 5,7 | 8,3 | 9,6 |
| Eingangssignal bis zur Stille | 20 | 135,6 | 145,2 | 148,9 |
| Eingangssignal bis zum endgültigen Verwerfen der Ausgabe | 20 | 374,5 | 382,4 | 383,4 |
| Erkennung mit Kaltstart | 21 | 2.214,8 | 3.223,3 | 3.473,8 |
| Ausgabe mit Kaltstart | 21 | 887,8 | 1.347,3 | 1.439,8 |

Damit blieb die Zeit bis zur Stille in allen 20 Durchgängen unter 300 ms. Das endgültige Verwerfen dauert länger, weil die App die Unterbrechung zuerst bestätigt. Die erste Frage wurde als „wie hoch ist der betrag“ erkannt. Bei der zweiten stand „die ist der preis“. Die Messreihe prüft Unterbrechung und Weiterführung der Sitzung. Sie misst keine allgemeine Transkriptionsgenauigkeit. Ein Test im Raum mit Mikrofon, Echo und Lautsprecher steht aus.

## Sprache und Aufgaben

Am 29.12.2026 bestanden die neun [Termin- und Mikrofonfälle](../tests/voice_tasks) mit einem eigenen statischen Build und Headless Chromium unter Windows. Die Prüfinstanz nutzt zwei synthetische Konten, eine temporäre Datenbank sowie die Loopback-Ports 18474 und 18475. Ein virtuelles Audiosignal ersetzt das Mikrofon. Die Gegenstelle liefert festgelegte Transkripte. Es gab keine echten Aufnahmen, Sprachausgaben über Lautsprecher oder Anfragen an externe Anbieter.

| Ablauf | Beobachtung |
| --- | --- |
| Sprache → Bezugsdatei → Termin → Änderung | Unter zwei angehängten Dateien war Kosten.txt ausdrücklich benannt. Die Freitagsprüfung wurde auf Donnerstag vorgezogen und umbenannt. Bis zur bewussten Bestätigung blieb der bisherige Stand unverändert. Drei Erkennungsvorgänge liefen einzeln, ohne Textmodell oder Synthese. |
| Datei vor dem ersten Lauf geändert | Die manuell gestartete Prüfung erkannte v2. Genau ein Hinweis erschien im richtigen Konto. Der nächste geplante Termin blieb erhalten und das zweite Konto sah weder Aufgabe noch Hinweis. |
| Mehrdeutige Angaben | Bei zwei Dateien ohne Namen im Auftrag und bei gleichem Aufgabentitel musste die gemeinte Datei beziehungsweise Aufgabe gewählt werden. Eine Änderung nach der Vorschau erforderte eine erneute Vorschau. |
| Zwei getrennte Sitzungen eines Kontos | Eine neue Dateiversion entwertete die alte Vorschau. Eine Vorschau der anderen Sitzung ließ sich nicht übernehmen. Bei konkurrierenden Bearbeitungen blieb der lokale Eingabetext bis zum bewussten Laden der aktuellen Fassung erhalten. |
| Mikrofon | Nach Abbruch des Formulars war die Spur beendet. Nur **Weiter zuhören** forderte einen neuen Zugriff an. Eine verspätete Freigabe und ein verspätetes Diktat nach Ablauf der Frist blieben wirkungslos. Der vorhandene Entwurf blieb erhalten. |
| Zeitgrenzen | Die simulierte Browseruhr prüfte zwei Minuten Inaktivität, die Warnung in den letzten 20 Sekunden, **Mehr Zeit** und das Ende nach 20 Minuten trotz fortgesetzter Mikrofonbedienung. Eine neue Aufnahme benötigte eine eigene Benutzeraktion. |

Die drei Axe-Prüfungen für Terminverschiebung am Desktop, die mobile Auswahl bei 360 Pixeln Breite und die Abschaltwarnung meldeten keine Verstöße. Die virtuelle Uhr prüft die Anwendungslogik. Sie misst weder die Erkennungsqualität noch die Gerätefreigabe eines bestimmten Smartphone-Betriebssystems.

Die Gegenprobe umfasste außerdem 27 klassische Sprachfälle, neun Echtzeitfälle, acht Aufgabenfälle, vier natürlich formulierte Erinnerungsabläufe und zwei Werktagsfälle. Die Instrumentierung für T15 muss über den Vite-Testserver laufen, weil sie das aktive Modul `audioGate.ts` benötigt. Im Abnahmelauf mit 20 synthetischen Unterbrechungen lagen die p95-Werte bei 151,3 ms vom Eingangssignal bis zum Pausieren und bei 0,3 ms von der lokalen Erkennung bis zum Pausieren. Diese Werte betreffen das Audioelement. Die Messung des hörbaren Ausgangs mit lokal erzeugten gesprochenen Testaufnahmen ist oben getrennt aufgeführt.

Alle 153 Frontendtests und 91 API- und Zeitplanertests des lokalen Prüflaufs bestanden. Die folgenden Befehle setzen installierte Projektabhängigkeiten und einen verfügbaren Playwright-Chromium voraus. Die zwei separat ausgeführten Docker-Prüfungen sind in diesen Zahlen nicht enthalten.

~~~powershell
.\node_modules\.bin\playwright.cmd test --config tests/voice_tasks/config.ts
.\node_modules\.bin\vitest.cmd run web/voiceSafety.test.ts web/microphone.test.ts web/voiceCommands.test.ts web/VoiceFocus.test.ts web/audioGate.test.ts web/realtimeAudio.test.ts web/taskIntent.test.ts web/taskSchedule.test.ts
uv run --offline --frozen python -B -m pytest -q tests/test_tasks.py tests/test_task_calendar.py tests/test_task_projects.py tests/test_task_recovery.py tests/test_task_changes.py tests/test_personal.py tests/events/test_ingress.py tests/test_voice.py tests/test_realtime.py --deselect=tests/test_voice.py::test_voice_docker_loopback
~~~

### Separate Prüfung mit lokalen Sprach- und OCR-Diensten

Beide optionalen Integrationstests liefen erfolgreich mit bereits vorhandenen Images in Docker Desktop. Die Prüfsummen von `speech.py` und `office_worker.py` stimmten mit den jeweiligen Dateien im Arbeitsverzeichnis überein. Für die OCR-Prüfung verwendete der Testprozess das lokale Image `chatbob-office:080-rc1`. Das ebenfalls vorhandene Image mit dem Tag `local` enthielt eine andere Version des Workers.

* `test_voice_docker_loopback` verwendete einen eigenen, nur an 127.0.0.1 gebundenen Sprachcontainer. eSpeak NG erzeugte die beiden Testaufnahmen. Vosk erkannte „Heute ist ein schöner Tag“ auf Deutsch vollständig. Im englischen Satz erkannte Vosk „the day“ statt „today“. Das geforderte Stichwort „day“ war vorhanden. Die Erkennung der Aufnahme und die der hochgeladenen WAV-Datei ergaben pro Sprache denselben Text.
* `test_real_local_ffmpeg_and_tesseract_roundtrip` erzeugte mit FFmpeg 8.1.1 einen stummen WebM-Clip. Tesseract las in zwei isolierten Aufrufen ohne Netzwerkanbindung die Nummer 4711 und den Betrag 385. Die gespeicherten Zeitmarken enthielten genau die geprüften Texte. Es gab keinen Modellaufruf.

Die Testcontainer und der lokale Sprach-Endpunkt wurden nach dem Lauf entfernt.

## Lokal wiederholen

Vorausgesetzt sind die installierten Projektabhängigkeiten, der Playwright-Browser Chromium, die beiden lokalen Docker-Images `chatbob-voice:check` und `chatbob-office:local` (durch `TEST_CHATBOB_OFFICE_IMAGE` auf einen separat gebauten lokalen Office-Tag umstellbar) sowie die synthetischen Testdateien [Kosten.xlsx](../tests/fixtures/Kosten.xlsx) und [Beleg.png](../tests/fixtures/Beleg.png). Der Lauf lädt keine Images nach. Beide Worker verwenden `--network=none`, ein schreibgeschütztes Dateisystem und keine eingebundenen Benutzerordner.

```powershell
.\node_modules\.bin\playwright.cmd test --config tests/voice/checks.config.ts --output .local/voice-checks/results

$env:CHATBOB_VOICE_SERIES = "20"
try {
  .\node_modules\.bin\playwright.cmd test --config tests/voice/checks.config.ts --output .local/voice-latency/default -g T03
} finally {
  Remove-Item Env:\CHATBOB_VOICE_SERIES
}
```

Die Messreihe schreibt `latency.json` in den jeweiligen Ergebnisordner. Die Werte unter `coldMs` für Erkennung und Ausgabe enthalten pro Aufruf den Start eines isolierten Containers. `VOICE_CHECKS_SENSITIVE=1` wählt das empfindlichere Profil. Mit `VOICE_CHECKS_VARIETY=1` wechseln die weiteren Rückfragen zwischen zehn Aufnahmen mit drei unterschiedlichen Stimmen. Ab 20 Unterbrechungen prüft der Lauf p95 unter 300 ms.

Der [Testserver](../tests/voice/checks_server.py) verwirft geerbte Chatbob-Einstellungen und richtet eine eigene temporäre Datenbank ein. Er nutzt nur die Loopback-Ports 18460, 18461 und 18462. Bereits laufende Instanzen werden nicht wiederverwendet. Der reguläre Abschluss wartet, bis der Testserver seine Datenbank entfernt hat. Ein Bildschirmfoto des aktiven Sprachchats liegt nach dem Lauf als `ocr-workbook-speech.png` im fallbezogenen Unterordner von `.local/voice-checks/results`.
