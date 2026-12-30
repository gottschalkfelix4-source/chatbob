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

### Lokaler Stand nach 0.8.1 · 30. Dezember

Beim [gemeinsamen Browsertest mit einem lokalen Textmodell](LOKALES-MODELL.md#wiederholbare-browserprobe-mit-testdaten) erzeugte eSpeak NG den Ton. Die App nahm ihn über einen virtuellen Eingang auf und schickte ihn an den lokalen Vosk-Dienst. „Speicherpreis“ wurde zu „streicher preis“, „Lass alle Formeln stehen“ zu „lassalle vorne stehen“. Bei der Rückfrage fehlte der Betrag von 60 Euro. In beiden Fällen pausierte der Eingang. Bis zur Textbestätigung ging kein neuer Auftrag an Qwen3. Der Test ersetzte den erkannten Satz im Prüffeld durch den Ausgangstext. Erst nach Bestätigung erreichte dieser Text das Modell. Die zweite Freigabe zur Dateiänderung blieb separat erforderlich.

[Fehlerhafte Erkennung](screens/selection/model-voice-raw.png) · [Vor dem Senden korrigiert](screens/selection/model-voice-checked.png) · [Antwort mit Rechnung](screens/selection/model-voice-reply.png)

Bei Zahlendiktaten, Eigennamen und Änderungsaufträgen empfiehlt sich **Sprachtext vor dem Senden prüfen**. Zwei korrigierte Aufnahmen sind eine konkrete Fehlerbeobachtung. Sie erlauben keine Aussage über die durchschnittliche Erkennungsqualität bei Menschen.

Die [Browserprüfung mit einer bewusst gesetzten Auswahl](../tests/voice/transcript.spec.ts) verwendete den erkannten Satz „Erhöhe alle Preise um zehn Prozent.“ Bei markiertem C3 und ausgeschalteter allgemeiner Textprüfung [pausierte die Aufnahme](screens/selection/voice-unbound.png). Bis zum Bestätigen gab es keinen Chat-Aufruf. Beim Korrigieren wechselte die Anzeige vom unbeschränkten Änderungsauftrag zu **Planung!C3**.

### Vergleich der lokalen Erkennung

Am 30. Dezember 2026 sprachen **Microsoft Hedda Desktop**, **Microsoft Katja** und **Microsoft Stefan** jeweils neun deutsche Sätze. Beide Erkenner bekamen dieselben 27 synthetischen WAV-Aufnahmen direkt im Arbeitsspeicher. [Einzelne Sätze, Transkripte und Zeiten](acceptance-1230/speech-comparison.json)

| Erkennung | Ganze Sätze nach Normalisierung identisch | Median | p95 |
|---|---:|---:|---:|
| Vosk Small | 19 von 27 | 533,1 ms | 997,1 ms |
| Whisper Small Q5_1 | 26 von 27 | 1.994,7 ms | 3.221,9 ms |

Der [Vergleich](../tests/voice/compare_windows.py) berücksichtigt die Buchstaben und Zahlen des ganzen Satzes. Er vereinheitlicht Großschreibung, Zeichen für Prozent und Euro sowie sieben im Test vorkommende Zahlen. Satzzeichen und Wortabstände entfallen. So gelten „Speicher Preis“ und „Speicherpreis“ als gleich. Bei „Erhöre“ anstelle von „Erhöhe“ mit der Stimme Stefan zählt der Satz als Abweichung. Die Werte beschreiben diese Beispiele. Echte Stimmen, Raumhall, Nebengeräusche und Dialekte wurden nicht gemessen.

Die Zeit beginnt mit dem Aufruf der Transkription im laufenden Dienst und endet beim Ergebnis. Bei Whisper schließt sie den Start des Kommandozeilenprogramms ein. Sprachsynthese, Containerstart und Chatantwort liegen außerhalb der Messung. Die Container liefen nacheinander mit bis zu drei CPU-Kernen, 2.200 MiB Speicher, schreibgeschütztem Dateisystem und ohne Netzwerk.

Für eine Wiederholung unter Windows zuerst die [Whisper-Variante](VOICE.md#whisper-als-zweite-lokale-erkennung) bauen. PowerShell 7, die genannten installierten Stimmen und eine neue Zieldatei werden benötigt. Bei anderen Stimmen die Namen entsprechend ändern.

```powershell
uv run --frozen python tests/voice/compare_windows.py `
    --image chatbob-vorschau-whisper:local `
    --voice 'Microsoft Hedda Desktop' --voice 'Microsoft Katja' --voice 'Microsoft Stefan' `
    --report .local/vergleich-1.json
```

Im [Browsertest mit Qwen3](LOKALES-MODELL.md#wiederholbare-browserprobe-mit-testdaten) blieben Preisauftrag und Rückfrage mit der Stimme Hedda sowohl bei Vosk als auch bei Whisper bis zur Bestätigung unverändert. Vosk lieferte „erhöhen nur den speicher preis um zehn prozent laß alle formeln stehen“. Der Satz enthält keine Interpunktion. Die App bezog „alle“ auf die Formeln und übergab für die Änderung allein C3. Die Rückfrage bezog sich auf die vier Zellen der geprüften Rechnung. [Erkannter Auftrag mit Whisper](screens/selection/whisper-first.png) · [Rückfrage](screens/selection/whisper-second.png) · [Rechnung](screens/selection/whisper-reply.png)

Im erweiterten Lauf erkannte Vosk bei beiden Preisaufträgen „lassalle alle formeln stehen“. Beim ersten Versuch hatte diese Wortdopplung den Dateiausschnitt von einer auf 21 Zellen vergrößert. Die Prüfung des Ausgangswerts stoppte den falschen Entwurf vor dem Speichern. Nach der Korrektur der Bereichserkennung enthielten beide Vorschläge genau C3. Die Rückfrage verwendete vier Zellen. Die allgemeine Frage zur neuen Fassung bezog sich auf alle 21 Zellen des Beispiels. [Ergebnisse mit Qwen3](WORKDAY.md#rückfrage-nach-dem-manuellen-speichern)

Bei sehr kurzen deutschen Beispielen erkannte die automatische Sprachwahl teils eine andere Sprache. Mit **Deutsch** und einer **Pause bis Satzende von 1.200 ms** blieben die beiden Sätze des Auftrags zusammen. Bei der vorherigen Einstellung von 750 ms konnte die rund 900 ms lange Pause der synthetischen Stimme den Auftrag teilen.

Der [separate Diensttest](../tests/voice/whisper_probe.py) prüft Deutsch, Englisch, eine automatische Spracherkennung und Stille sowie die Ablehnung eines falschen Modellnamens, einer ungültigen Sprache und beschädigter oder zu langer WAV-Daten. Er läuft in einem getrennten lokalen Whisper-Testcontainer.

### Messungen zur Unterbrechung

Die [Einzelmessungen und Zusammenfassung](acceptance-1230/speech.json) enthalten nur die Messwerte für synthetische Audiosignale.

Der Durchlauf mit `CHATBOB_VOICE_SERIES=20` und `VOICE_CHECKS_VARIETY=1` wechselte zwischen zehn Rückfragen mit drei synthetischen Stimmen. Der Browser verwendete die normale Aufnahmekette. Die virtuelle Audioausgabe blieb ohne Verbindung zu einem Lautsprecher. Die Werte sind Millisekunden. Bei 20 Messungen entspricht p95 dem zweithöchsten Messwert.

| Abschnitt | n | Median | p95 | Maximum |
|---|---:|---:|---:|---:|
| Erstes Eingangssignal bis zum lokalen Pausieren | 20 | 148,2 | 224,4 | 300,3 |
| Pausieren bis zur Stille | 20 | 3,6 | 5,9 | 6,9 |
| Erstes Eingangssignal bis zur Stille | 20 | 152,1 | 226,6 | 302,8 |
| Erstes Eingangssignal bis zum Verwerfen der Restantwort | 20 | 399,1 | 747,8 | 1.033,2 |
| Spracherkennung mit Containerstart | 21 | 1.847,9 | 2.230,9 | 2.402,3 |
| Sprachausgabe mit Containerstart | 21 | 787,1 | 903,3 | 1.173,8 |

Die Ausgabe verstummte im 95. Perzentil innerhalb der geforderten 300 ms. Ein einzelner Versuch lag darüber. Die Zeit bis zum Verwerfen enthält die zusätzliche Prüfung, ob tatsächlich weitergesprochen wurde. Währenddessen ist die Ausgabe bereits stumm. Diese Prüfung umfasst die lokale OCR, einen fortgesetzten Gesprächszweig mit einer XLSX-Datei und einen kontrollierten Textanbieter.

Bei einer [zweiten Reihe mit der gebauten Weboberfläche](acceptance-1230/speech-production.json) pausierte die Ausgabe im p95 nach 243,2 ms. Am virtuellen Ausgang war nach 250,9 ms Stille, der langsamste Versuch brauchte 258,0 ms. Der Browser verwarf die verbleibende Ausgabe im p95 nach 842,3 ms. Parallel liefen weitere Browserprüfungen. Einschließlich des Containerstarts brauchten die 21 Erkennungsaufrufe im p95 6.000,5 ms und die 21 Ausgaben 2.763,9 ms. Beide Reihen messen die Unterbrechung getrennt von der Wartezeit auf die nächste Antwort.

**Satzende und Unterbrechung.** Bei Stille kann Firefox dem Aufnahmeprozessor ganze Blöcke ohne Eingangskanal übergeben. Dann zählt die Dauer des stummen Blocks weiter. Es wird kein vorheriger Ton wiederholt. Die [vier Tests des Prozessors](../web/capture.test.ts) prüfen 16, 44,1 und 48 kHz sowie einen angefangenen Block. Der [Firefox-Ablauf](WORKDAY.md) erreichte mit dem virtuellen Eingang wieder die Zelländerung und die Erinnerung. Der WebKit-Build auf diesem Windows-Rechner bot die dafür benötigte Aufnahmefunktion nicht an.

Nach der Änderung lief die [dritte Messreihe](acceptance-1230/speech-capture.json) wieder in Chromium. Bei 20 Unterbrechungen lagen die Zeiten vom ersten Signal bis zur Stille im Median bei 151,1 ms, im p95 bei 206,2 ms und höchstens bei 237,1 ms. Die Bestätigung der Unterbrechung benötigte im p95 748,7 ms. Für die Erkennung und die Ausgabe einschließlich Containerstart ergaben sich bei je 21 Aufrufen 3.706,8 und 1.865,8 ms im p95. Die drei Reihen bleiben getrennt, weil sich der Testaufbau und die Rechnerlast unterschieden.

**Erkennungsqualität.** Der [netzlose Sprachtest](../tests/voice/offline_probe.py) lieferte für alle zwölf Hörproben Text und wählte in beiden automatischen Fällen die passende Sprache. Beim Speicherpreis wurde „Lass alle Formeln stehen“ als „lassalle vorne stehen“ erkannt. Auch bei Zellbezügen, Namen und Beträgen kamen Fehler vor. Diese Stichprobe belegt keine Erkennungsquote für menschliche Stimmen.

**Kontrolle vor dem Senden.** Die [Browserprüfung](../tests/voice/transcript.spec.ts) verwendete die lokale Spracherkennung mit virtueller Tonquelle und korrigierte die erkannten Sätze im Eingabefeld. Die App hielt die Aufnahme währenddessen an. Ein Wechsel von C3 auf B3 erzeugte keine Modellanfrage. Ein erneut auf C3 gerichteter Auftrag ergab 3.360 € im Entwurf und nach Verwerfen wieder 3.300 €. Die Freigabe einer eigenen Regel legte genau eine neue Version für D2:D4 an. Das Textmodell antwortete nach einem Testskript. Die Option bleibt bei neuen Konten ausgeschaltet.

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

Vorausgesetzt sind die installierten Projektabhängigkeiten, der Playwright-Browser Chromium, die beiden lokalen Docker-Images `chatbob-voice:check` und `chatbob-office:local` sowie die synthetischen Testdateien [Kosten.xlsx](../tests/fixtures/Kosten.xlsx) und [Beleg.png](../tests/fixtures/Beleg.png). Eigene lokale Tags kannst du in `TEST_CHATBOB_VOICE_IMAGE` und `TEST_CHATBOB_OFFICE_IMAGE` angeben. Die Image-Namen bleiben `chatbob-voice` und `chatbob-office`. Der Lauf lädt keine Images nach. Beide Worker verwenden `--network=none`, ein schreibgeschütztes Dateisystem und keine eingebundenen Benutzerordner.

```powershell
.\node_modules\.bin\playwright.cmd test --config tests/voice/checks.config.ts --output .local/voice-checks/results

$env:CHATBOB_VOICE_SERIES = "20"
$env:VOICE_CHECKS_VARIETY = "1"
try {
  .\node_modules\.bin\playwright.cmd test --config tests/voice/checks.config.ts --output .local/voice-latency/default -g T03
} finally {
  Remove-Item Env:\CHATBOB_VOICE_SERIES
  Remove-Item Env:\VOICE_CHECKS_VARIETY
}
```

Die Messreihe schreibt `latency.json` in den jeweiligen Ergebnisordner. Die Werte unter `coldMs` für Erkennung und Ausgabe enthalten pro Aufruf den Start eines isolierten Containers. `VOICE_CHECKS_SENSITIVE=1` wählt das empfindlichere Profil. Mit `VOICE_CHECKS_VARIETY=1` wechseln die weiteren Rückfragen zwischen zehn Aufnahmen mit drei unterschiedlichen Stimmen. Ab 20 Unterbrechungen prüft der Lauf p95 unter 300 ms.

Der [Testserver](../tests/voice/checks_server.py) verwirft geerbte Chatbob-Einstellungen und richtet eine eigene temporäre Datenbank ein. Er nutzt nur die Loopback-Ports 18460, 18461 und 18462. Bereits laufende Instanzen werden nicht wiederverwendet. Der reguläre Abschluss wartet, bis der Testserver seine Datenbank entfernt hat. Ein Bildschirmfoto des aktiven Sprachchats liegt nach dem Lauf als `ocr-workbook-speech.png` im fallbezogenen Unterordner von `.local/voice-checks/results`.
