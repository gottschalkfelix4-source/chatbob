# Gemeinsame Browserprüfung für Sprachchat und Kontowechsel

Die [drei Playwright-Fälle](../tests/voice/checks.spec.ts) verbinden Datei- und Sprachverarbeitung, Unterbrechung und Kontowechsel in der tatsächlich ausgelieferten React-Anwendung über einen eigenen Vite-Testserver. Der letzte vollständige Lauf bestand unter Windows in Headless Chromium mit einer Bildschirmgröße von 1512 × 960.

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
- In einem vollständigen Lauf vergingen **395 ms** vom Start der zweiten Testaufnahme bis zur bestätigten Pause des Audioelements. Diese Einzelmessung umfasst die Spracherkennungsschwelle im Browser. Die [separate Messreihe](VOICE.md) unterscheidet den Beginn des Eingangssignals und den erkannten Spracheinsatz. Ein Hörtest mit physischem Mikrofon, Echo und tatsächlichem Lautsprecher bleibt offen.
- Das kleine Vosk-Modell erkannte die Schlüsselwörter „Betrag“ und „Preis“. Beim zweiten Satz traten unterschiedliche Wortfehler auf. Der Test prüft die unveränderte Weitergabe des jeweiligen Transkripts. Die Erkennungsqualität im Alltag lässt sich daraus nicht ableiten.
- Tesseract liest das synthetische PNG über den [isolierten OCR-Worker](../tests/document_checks_worker.py). Der [Textadapter](../tests/voice/checks_gateway.py) prüft die übergebenen Werte und erzeugt deterministische Antworten. Pro Sprachfrage werden nacheinander genau eine Transkription, eine Chatantwort und eine Sprachausgabe angefordert. Die gemessene höchste Zahl gleichzeitiger Modellanfragen betrug eins.
- Ein externer KI-Anbieter, eine native Push-Zustellung, ein echtes Betriebssystembanner und mobile Berechtigungsdialoge sind hier nicht beteiligt.

## Lokal wiederholen

Vorausgesetzt sind die installierten Projektabhängigkeiten, der Playwright-Browser Chromium, die beiden lokalen Docker-Images `chatbob-voice:check` und `chatbob-office:local` sowie die synthetischen Testdateien [Kosten.xlsx](../tests/fixtures/Kosten.xlsx) und [Beleg.png](../tests/fixtures/Beleg.png). Der Lauf lädt keine Images nach. Beide Worker verwenden `--network=none`, ein schreibgeschütztes Dateisystem und keine eingebundenen Benutzerordner.

```powershell
.\node_modules\.bin\playwright.cmd test --config tests/voice/checks.config.ts --output .local/voice-checks/results
```

Der [Testserver](../tests/voice/checks_server.py) verwirft geerbte Chatbob-Einstellungen und richtet eine eigene temporäre Datenbank ein. Er nutzt nur die Loopback-Ports 18460, 18461 und 18462. Bereits laufende Instanzen werden nicht wiederverwendet. Der reguläre Abschluss wartet, bis der Testserver seine Datenbank entfernt hat. Ein Bildschirmfoto des aktiven Sprachchats liegt nach dem Lauf als `ocr-workbook-speech.png` im fallbezogenen Unterordner von `.local/voice-checks/results`.
