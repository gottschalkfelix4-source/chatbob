# Sprache, Diktat und Vorlesen

## Benutzung

1. Im Chat öffnet das Mikrofon das Diktat. Das Sprechsymbol startet ein Gespräch im aktiven Zweig. Beim Diktat bleibt der Text im Eingabefeld, bis du ihn selbst sendest. Der Lautsprecher unter einer Antwort liest sie ohne Mikrofon vor.
2. Ein Klick startet Diktat, Sprachchat oder Vorlesen. Die Ziele stehen am Sprachsymbol und unter **Einstellungen → Sprache**. Für eine Aufnahme kann der Browser die Mikrofonfreigabe verlangen. Chatbob prüft die gewählten Ziele und den Kontext vor der Übertragung. Ein zusätzliches Ziel, neue externe Quellen oder eine Aktion können weiterhin eine gesonderte Freigabe erfordern.
3. Im Sprachchat beendet eine Pause den Satz. Du kannst während einer Antwort dazwischenreden, die Ausgabe pausieren oder abschalten, das Mikrofon stummschalten und den Fokusmodus öffnen. Ohne bestätigte Echounterdrückung verwendet Chatbob beim gesprochenen Dialog die Sprechtaste. Halte sie mit Maus, Touch, Leertaste oder Enter gedrückt. Änderungen an Dateien müssen am Bildschirm bestätigt werden.
4. Unter **Einstellungen → Sprache** stehen Mikrofon, Stimme, Hörprobe, Tempo, Empfindlichkeit, Pause, Teilaufnahmen, Erkennungssprache und Sprechtaste bereit. Die Mikrofonwahl bleibt pro Konto in diesem Browser. Die Gerätekennung gelangt weder ins Profil noch in Exporte. Ohne Auswahl gilt der Systemstandard. Einige Browser zeigen weitere Geräte erst nach der ersten Freigabe an. Automatisch, Deutsch und Englisch lassen sich im Sprachbalken umschalten. Eine andere Stimme braucht eine passende Kennung des Ausgabedienstes.

[Desktop mit Arbeitsmappe](screens/desktop/voice.png) · [360 px breiter Bildschirm](screens/mobile/voice.png)

### Den erkannten Text vor dem Senden prüfen

Wenn Beträge, Namen oder Termine genau stimmen müssen, aktiviere unter **Einstellungen → Sprache** die Option **Sprachtext vor dem Senden prüfen**. Speichere die Einstellung und starte den klassischen Sprachchat. Die Option ist pro Konto zunächst ausgeschaltet.

1. Markiere für einen Excel-Auftrag zum Beispiel **Planung!D2:D4** und sprich deinen Satz. Die Aufnahme pausiert nach der Erkennung. Prüfe den Bereich und korrigiere den Text, zum Beispiel „Hebe im markierten Bereich Werte über 625,50 € grün hervor.“
2. **Neu sprechen** verwirft den Text und schaltet das Mikrofon wieder frei. **Text bestätigen** verwendet den angezeigten Text. Die Eingabetaste fügt eine neue Zeile ein. Beim Auflegen verfällt der unbestätigte Text. Wechselt die Markierung vor der Bestätigung, sprich den Auftrag für die neue Auswahl erneut.
3. Für eine [Excel-Regel](DOCUMENT-CHECKS.md#excel-regel-für-einen-schwellenwert) prüfst du danach noch den Änderungsvorschlag. Erst **Annehmen → Version speichern** legt die nächste Fassung an. Für einen Termin bestätigst du den Zeitplan gesondert.

**Achte auf das Änderungsziel.** Hast du C3 markiert und der Erkenner liefert „Erhöhe alle Preise“, erscheint [Nicht auf eine Auswahl begrenzt](screens/selection/voice-unbound.png). Bei einem Änderungsauftrag für dieselbe Datei pausiert Chatbob auch ohne die allgemeine Textprüfung, wenn das Ziel von deiner bewussten Markierung abweicht. Korrigiere den Text, bis unter **Änderungsziel** die gewünschte Stelle erscheint, oder nimm den Satz neu auf. Prüfe bei einer absichtlichen Erweiterung, ob das Modell mehr Inhalt aus der Datei erhalten darf.

Der konfigurierte Erkennungsdienst hat die Aufnahme zu diesem Zeitpunkt bereits verarbeitet. Das Textmodell erhält den Auftrag erst nach der Bestätigung. Solange du den Text prüfst, ist die Mikrofonspur deaktiviert. Der Browser kann das Gerät weiterhin als belegt anzeigen. **Auflegen** gibt es frei. Die Option verändert weder das Diktat noch den direkten Echtzeitdialog.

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

Wählst du in **Kosten.xlsx** bewusst **Planung!C3** aus, gilt „Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.“ für diese Zelle. Die Startposition A1 zählt dafür nicht als bewusst getroffene Auswahl. Für mehrere Zellen nenne den Bereich oder sprich von der markierten Auswahl. Wechselt die Markierung während der Erkennung, wiederhole den Auftrag.

Im [Vergleich](screens/selection/voice-price-draft.png) steigt der Einzelpreis von 150 € auf 165 €. Vier Stück erhöhen die Gesamtkosten um 60 € auf 3.360 €. **Verwerfen** lässt die bisherige Fassung bestehen. **Annehmen → Version speichern** sichert die Änderung. Ein gesprochenes „Ja“ genügt dafür nicht. Die [Teststrecke](VOICE-CHECKS.md) verwendet synthetisches Audio, einen festen Textanbieter und für die lokale Erkennung Vosk. Die Genauigkeit mit deinem Mikrofon kann abweichen.

Auf dem lokalen Netzwerk benötigt der Browser für die Mikrofonfreigabe normalerweise eine vertrauenswürdige HTTPS-Adresse. Die direkte HTTP-Adresse des Unraid-Servers eignet sich für die Texteingabe.

## Eigener CPU-Sprachdienst

Das optionale Compose-Overlay ergänzt die Anwendung um einen von außen nicht veröffentlichten Container. Nur der App-Server und `voice` teilen das interne Netzwerk `speech`. Die Webanwendung und ein separat gewähltes Textmodell bleiben unabhängig. Dieser Dienst enthält ausschließlich Spracherkennung und Synthese.

```sh
docker compose -f compose.yaml -f deploy/voice/compose.yaml config --quiet
docker compose -f compose.yaml -f deploy/voice/compose.yaml up -d --build
docker compose -f compose.yaml -f deploy/voice/compose.yaml ps
```

Der Dienst besitzt selbst keine Anmeldung. Nie einen Port dafür im LAN oder Internet veröffentlichen. Er braucht keine persistenten Daten. Das Dateisystem ist schreibgeschützt, temporäre Daten liegen im begrenzten Arbeitsspeicher. Es gibt keine GPU-Abhängigkeit.

### Sprachdienste verbinden und prüfen

1. Öffne als Administrator **Verwaltung → Verbindungen → Lokale Sprache**. Das Fenster zeigt das Ziel `http://voice:8189/v1` und die freien Dienstplätze. Der eigene Docker-Dienst braucht keinen Schlüssel. Die externe Weiterleitung bleibt ausgeschaltet.
2. Erlaube interne Ziele für Administratoren, falls das in deiner Installation gewünscht ist. Prüfe den Hostnamen und die aufgelösten Adressen und bestätige das Ziel. Wähle **Speichern und prüfen**. Dieser Schritt ruft nur die Modellliste ab. Eine geänderte Containeradresse erfordert eine neue Freigabe.
3. Das aktuelle Sprachimage meldet `vosk-small` für die Erkennung und `espeak-ng` für die Ausgabe. Die Verwaltung belegt nur freie Plätze. Bereits verwendete Ziele bleiben erhalten. Bei einem älteren Image oder einer bestehenden Verbindung kannst du unter **Dienste** die beiden Zuordnungen einzeln prüfen oder ändern. Diese Dienste erzeugen keine Chatantworten.
4. Öffne die Verbindung und wähle **Sprachdienste prüfen**. Die Schaltfläche erscheint, wenn dein Konto auf beide Dienste derselben lokalen Verbindung mit den Standardrouten zugreifen kann. Prüfe den Beispielsatz auf Deutsch oder Englisch und starte die Probe. Zwei Aufrufe zählen zum Sprachkontingent. Der Browser zeigt die Laufzeiten, den erkannten Wortlaut und etwaige Unterschiede an. Die Wiedergabe startest du selbst. Dafür ist kein Mikrofon nötig. Beim Schließen wird die lokale Hörprobe freigegeben.

Als Stimme eignen sich `de`, `de+f3`, `de+m3`, `en-us`, `en-us+f3` und `en-us+m3`. `en` ist Englisch, `alloy` ein Alias für `de`.

* Für ein vollständig lokales Gespräch zusätzlich ein lokales Textmodell und „Nur lokal“ wählen. Beispielsweise kann ein getrennt betriebener, OpenAI-kompatibler Textserver Chatantworten liefern. Ein externer Synthesedienst bleibt im lokalen Modus gesperrt. Ist nur die Ausgabe gesperrt oder ausgefallen, funktioniert der Textdialog weiter.
* Für Mikrofonzugriff einen sicheren Browserkontext über HTTPS oder localhost verwenden. Eine HTTP-Adresse im LAN reicht nicht. Browser müssen [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet) unterstützen. Bei belegtem Gerät andere Aufnahmen beenden, bei blockiertem Zugriff die Website-Berechtigung überprüfen. Gerätelisten können vor der ersten Freigabe unvollständig sein.

### Whisper als zweite lokale Erkennung

Für die [Windows-Vorschau](../README.md#getrennte-vorschau-unter-windows) kannst du Whisper zusätzlich zum normalen Vosk-Dienst starten. Die erste Variante ergänzt nur die Erkennung. Die zweite startet außerdem das [lokale Textmodell](LOKALES-MODELL.md). Wähle einen der beiden Befehle.

```powershell
.\Vorschau-Chatbob.ps1 -MitWhisper
.\Vorschau-Chatbob.ps1 -MitWhisper -MitTextmodell
```

1. Sichere offene Änderungen vor dem Wechsel der Startvariante. Der erste Build lädt zusätzlich den Compiler, die Quellen und rund 190 MB Modellgewichte. Der zusätzliche Dienst verwendet die CPU, darf bis zu drei Kerne und 2.200 MiB Speicher nutzen und hat keinen veröffentlichten Port.
2. Öffne **Verwaltung → Verbindungen → Lokale Sprache mit Whisper**. Prüfe [das Ziel](screens/selection/whisper-360.png) `http://whisper:8189/v1` und gib es nur frei, wenn es zum eigenen internen Compose-Netz gehört. **Speichern und prüfen** ruft die Modellliste ab und belegt freie Plätze mit `whisper-small` und `espeak-ng`.
3. Sind Vosk oder ein anderer Dienst bereits eingerichtet, bleiben die bestehenden Ziele erhalten. Zum Wechsel unter **Dienste** die **Spracherkennung** der Verbindung **Chatbob Whisper** und das Modell `whisper-small` wählen. Für die [gemeinsame Hörprobe](screens/selection/whisper-check.png) auch **Sprachausgabe** dieser Verbindung und `espeak-ng` zuordnen. Das verändert die zentralen Sprachdienste. Prüfe die Zugriffsrechte der betroffenen Konten. Ein Wechsel zu Vosk erfolgt entsprechend über **Chatbob Sprache** mit `vosk-small`.
4. Für deutsche Excel-Aufträge im Sprachbalken **Deutsch** wählen. Bei mehreren Sätzen unter **Einstellungen → Sprache** die **Pause bis Satzende** ausprobieren. 1.200 ms funktionierten mit unserer synthetischen Teststimme. Beim voreingestellten Wert von 750 ms endete die Aufnahme schon vor dem zweiten Satz. Aktiviere **Sprachtext vor dem Senden prüfen**. Prüfe insbesondere Beträge und Zelladressen.
5. Vor einem Wechsel zurück zum Betrieb ohne Whisper die Dienste neu zuordnen, dann die Vorschau mit `.\Vorschau-Chatbob.ps1 -Aktion Stopp` anhalten und ohne `-MitWhisper` starten. Ein laufender Zusatzdienst bleibt bei erneutem Start erhalten. Die App wechselt bei einem Ausfall nicht selbstständig zu Vosk oder einem externen Ziel.

Für eigene Compose-Installationen die [Whisper-Erweiterung](../deploy/voice/whisper.yaml) zusätzlich zu den bisherigen Dateien verwenden. Der Build benötigt BuildKit und Compose mit benannten Build-Kontexten. Das optionale Image baut auf dem Sprachimage derselben Installation auf. Sein Dienst hat ein eigenes internes Netzwerk mit der App, ein schreibgeschütztes Dateisystem und keine Datenvolumes. Die Beispielkonfiguration startet Whisper nach einem Docker-Neustart nur auf Anforderung.

```sh
docker compose -f compose.yaml -f deploy/voice/compose.yaml -f deploy/voice/whisper.yaml up -d --wait --build
```

Der [Adapter](../deploy/voice/whisper_local.py) übergibt neu erstelltes PCM-WAV über die Standardeingabe an whisper.cpp. Er liest das Transkript direkt aus der Standardausgabe. Die Erkennung erfolgt pro Aufnahme in einem eigenen Prozess. Bei kurzen Aufnahmen wird nur das benötigte Zeitfenster mit etwas Rand verwendet. Die automatische Sprachwahl kann bei kurzen Sätzen fehlschlagen. Liegt die erkannte Sprache außerhalb von Deutsch und Englisch, bleibt der Text leer. Bei Stille wird keine Modellanfrage ausgeführt. [Messergebnisse und Grenzen](VOICE-CHECKS.md#vergleich-der-lokalen-erkennung)

### Bestandteile und Netzwerk

| Bestandteil | Zweck und Lizenz |
| --- | --- |
| Python 3.12 auf Debian Trixie | CPU-Dienst. Python 3.12 enthält den hier verwendeten PCM-Konverter. Ein Upgrade auf 3.13 oder neuer braucht einen Ersatz. |
| [Vosk 0.3.45](https://pypi.org/project/vosk/0.3.45/) | Lokale Erkennung, Apache-2.0. WAV wird intern auf [16 kHz, Mono, 16 Bit](https://alphacephei.com/vosk/install) umgerechnet. |
| [Vosk small DE und EN-US 0.15](https://alphacephei.com/vosk/models) | Zwei Apache-2.0-Modelle. Der Build lädt die Archive und prüft ihre SHA-256-Werte in [fetch_models.py](../deploy/voice/fetch_models.py). |
| [whisper.cpp 1.9.6](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6) und [Whisper Small Q5_1](https://huggingface.co/ggerganov/whisper.cpp) | Freiwillige CPU-Variante. [Laufzeit](https://github.com/ggml-org/whisper.cpp/blob/v1.9.6/LICENSE) und [Modell](https://github.com/openai/whisper#license) unter MIT. [Build](../deploy/voice/whisper.Dockerfile) mit festem Quellstand, Prüfsummen und Lizenztexten im Image. |
| [eSpeak NG](https://github.com/espeak-ng/espeak-ng) | Synthetische Sprachausgabe, GPL-3.0 oder neuer. [Aufruf](https://manpages.debian.org/trixie/espeak-ng/espeak-ng.1.en.html) über Klartext auf stdin. Getestet mit 1.52.0. |
| FastAPI, Uvicorn, python-multipart | HTTP-Adapter. Versionen, transitive Pakete und Hashes im [Lockfile](../deploy/voice/requirements.txt). |

Beim Build werden die Python- und Debian-Pakete, das Basisimage, PyPI-Dateien und Modellarchive von alphacephei.com benötigt. Der laufende Dienst verarbeitet Anfragen nacheinander. Er benötigt keine Internetverbindung. `GET /health` meldet die Bereitschaft des Dienstes. Bei Vosk lädt er die Modelle beim Start, bei Whisper prüft er Programm und Modellgröße. Ob die Erkennung funktioniert, zeigt die Hörprobe. `GET /v1/models` listet ihre Dienst-IDs. `POST /v1/audio/transcriptions` akzeptiert Multipart mit `model`, `file` und optional `language`. Die lokale Komponente akzeptiert nur Mono-PCM-WAV, 16 Bit, 8–96 kHz, maximal 240 Sekunden. `POST /v1/audio/speech` erwartet JSON mit `model`, `input`, `voice`, `speed` und `response_format=wav`.

### Vertraulichkeit, Abbruch und Grenzen

* Der Browser verarbeitet Audioblöcke von 20 ms, im Freisprechen mit höchstens 260 ms Vorlauf. Abtastraten über 48 kHz werden im Browser auf 48 kHz reduziert. Damit passt die vollständige Aufnahme von maximal 50 Sekunden in das Limit von 6 MiB. Am Limit erscheint der Text zur Prüfung im Eingabefeld. Die Sprechtaste übermittelt keine Blöcke vor dem Drücken.
* Zusätzliche Teilaufnahmen sind standardmäßig aus. Wer diese Option aktiviert, erhält nach gut drei Sekunden und danach in wachsenden Abständen vorläufige Transkriptionen. Dabei wird der bisherige Ausschnitt erneut übermittelt. Nur das endgültige Ergebnis gelangt als Frage in den Chat. Teilaufnahmen können separat berechnet werden.
* Chatbob verarbeitet Mikrofon-WAVs im Arbeitsspeicher und entfernt Zusatzdaten vor der Weitergabe. Sie werden weder als Datei noch als Chatnachricht gespeichert. Ein bewusst hochgeladener Audioclip ist dagegen eine normale Datei. Seine Transkription aktualisiert die Suchdaten dieser Version. Diktattext unterliegt der Entwurfsspeicherung, versendeter Text dem Chatverlauf und ein temporärer Chat seiner eigenen Ablaufzeit. Externe Dienste haben eigene Speicher- und Abrechnungsregeln.
* Anfragen enthalten das bestätigte Ziel, die Verbindungsrevision, das Dienstmodell und die betroffenen Ressourcen. Der Server prüft Berechtigung und lokale Bindung vor der Weitergabe, während des Wartens und vor Rückgabe. Pro Host serialisiert der Server die Aufrufe. Bei gemeinsamem Host kann die erste Synthese deshalb bis zum Ende eines laufenden Chatstreams warten. Bei getrennten Zielen startet sie schon mit dem ersten passenden Satz.
* Ein Stopp beendet die Wiedergabe lokal, verwirft vorgemerkte Abschnitte und bricht laufende Anfragen ab. Bei einem Sprachturn erhält der betroffene Beitrag eine Schätzung der bereits abgespielten Zeichen. Das ist keine Messung des tatsächlich Gehörten. Bereits versandte Aufträge können extern weiterlaufen. Satzweise Ausgabe überspringt erkannte Codeblöcke, URLs und Tabellen. Mikrofon- und Aufnahmefehler lassen die Texteingabe verfügbar.
* Chatwechsel, Abmeldung, Verlassen der Seite, Ausblenden des Chats und Verbindungsabbruch schließen den Audiokontext und [stoppen die Aufnahme](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/stop). Eine verspätete Berechtigung wird verworfen. Wiederverbinden startet keine Aufnahme. Im schmalen Layout beendet der Wechsel zur alleinigen Dokumentansicht den Sprachchat. Am Desktop lassen sich Dokument und Sprachbalken parallel nutzen.
* Die Erkennung nutzt einen Pegelschwellwert und die Echounterdrückung des Browsers. Bei starker Rückkopplung, Dialekt oder Lärm Headset oder Sprechtaste verwenden. Die automatische Sprachwahl von Vosk vergleicht die Wortkonfidenz über die abgedeckte Sprechzeit der beiden verfügbaren Modelle. Bei fast gleichen Ergebnissen ziehen wir häufige Funktionswörter beider Sprachen hinzu. Mischsprache, Akzente, Namen und Fachbegriffe bleiben fehleranfällig.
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
