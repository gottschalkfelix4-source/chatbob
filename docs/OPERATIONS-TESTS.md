# Prüfbericht für Administration und Betrieb

## Browser und Benachrichtigungen

Am 30. Dezember 2026 lief der [interaktive Browser](BROWSER.md) in Docker Desktop als UID 10001, ohne Netzwerk und ohne Zugriff auf die Daten der Web-App. Der lokale HTTPS-Test verwendet eine temporäre Zertifizierungsstelle und `museum.example` als Testdomain. Alle Anmeldungen sind synthetisch.

| Prüfung | Beobachtung |
|---|---|
| [Anfragen und Isolation](../tests/ops_interactive.py) | 17 bestätigte HTTPS-Aufrufe je Durchlauf. Zwei Konten und ein zweites Profil desselben Kontos hatten getrennte Cookies und getrennten lokalen Speicher. Anmeldung nach Ablehnung erneut möglich. Nur zwei Anmelde-POSTs erreichten das Testziel. Das vierte gleichzeitige Profil wurde abgewiesen. Direkt nach dem Schließen eines Profils konnte ein neuer, leerer Browser den Platz übernehmen. |
| Freigaben | Ein HTTP-303-Ziel benötigte eine eigene Freigabe. Die JS-Aktion nach zweimaligem Auslösen und einmaliger Ablehnung kam einmal an. CSS und JavaScript ließen sich zusammen erlauben. Ein Frame und ein fremder Host blieben gesperrt. Der Entzug der Domain machte ein offenes Ticket unbrauchbar. |
| Fristen mit laufender Uhr | Die Bestätigung einer über 85 Sekunden alten Anfrage löste keinen HTTPS-Abruf aus. Nach mehr als 45 Sekunden ohne Kontakt zum Browserdienst ließ sich die Sitzung nicht weiterverwenden. Ein pausiertes Profil lief nach fünf Minuten trotz regelmäßiger Bildabfragen ab. Die weiterhin bediente Sitzung endete nach 20 Minuten. Direkt nach beiden Fristen verlangte ein neu geöffnetes Profil wieder eine Anmeldung. Der Website-Speicher war leer. |
| [Oberfläche](../tests/interactive.spec.ts) | Je fünf Fenstergrößen bei Chromium, Firefox und WebKit, insgesamt 15 Anmeldungen und drei zusätzliche Tests zum Entzug der Freigabe über ein zweites Konto. Breiten 360, 768, 1366, 1440 und 1920 Pixel. Alle Anmeldetests mit Texteingabe, Passwort, Formular, Anmeldung, Ablehnung, Pause und Ende. Geprüft wurden außerdem die Vergrößerung und Escape, ein simuliertes Sichtbarkeitsereignis, horizontales Überlaufen und axe-Prüfungen im Browserbereich. |
| Parallele Anmeldung | In Chromium, Firefox und WebKit griffen drei Browserprofile über zwei Chatbob-Konten auf die Testseite zu. Ein Chatbob-Konto verwendete dort zwei verschiedene Anmeldungen. Beim Neuladen zeigten die Profile jeweils ihren eigenen Namen und Speicher. Die Abmeldung auf der Testseite und die Abmeldung eines anderen Chatbob-Kontos ließen das erste Profil unberührt. |
| Touch | Bei 320, 393 und 768 CSS-Pixeln Breite prüften Chromium und WebKit den Tipp ins Seitenbild, die Eingabe bei verkleinerter Höhe, die Drehung mit einem ausgefüllten Passwortfeld, den Formularversand, Pause und Ende. Die verringerte Höhe simulierte den Platzbedarf einer Bildschirmtastatur. |
| Netzwerk | Ein getrennter anonymer, bestätigter HTTPS-Abruf von `https://httpbin.org/html` über den regulären Transport lieferte HTTP 200, 3.741 Byte, Überschrift und Seitenbild. Die Anmeldetests blieben auf der lokalen Testseite. |
| [DockerMan](../tests/ops_unraid.py) | 32 Linux-Tests mit simulierten Docker-, curl- und IP-Befehlen. Darunter Offline-Einrichtung, bereits angepasste Vorlagen, manipulierte Prüfdaten und fehlende Sandbox. Kein Zugriff auf einen Unraid-Server. |
| [SMTP und Web Push](../tests/ops_channels.py) | [Mailpit](https://mailpit.axllent.org/docs/install/docker/) erhielt eine Bestätigung und eine neutrale Erinnerung. Die lokale Web-Push-Gegenstelle prüfte die Nachricht. Über die DevTools-Schnittstelle gelangte sie an den echten Service Worker in Chromium. Anzeige, Rückmeldung und Schutz vor Doppelzustellung funktionierten. Nach dem Abmelden waren beide Testhinweise entfernt. Der Test umfasst weder ein externes Postfach noch den Push-Dienst eines Geräteanbieters. |

### Tests wiederholen

In einer frischen Arbeitskopie mit lokalem Docker und freiem Projektnamen ausführen. Die folgenden Bash-Befehle verwenden eigene Testvolumes. Die Test-App bindet ausschließlich an die lokale Adresse. Vor dem Aufräumen die Namen und die Projektzuordnung der Testcontainer prüfen. Unter Windows dieselben Tests mit unveränderten UTF-8-Quellen und lokalen Pfaden durchführen.

Für die 27 Oberflächentests die Test-App je Gesamtlauf frisch starten. Die Anmeldebegrenzung von zwölf Versuchen je Konto innerhalb von fünf Minuten gilt auch dort. In einem ersten kombinierten Lauf mit denselben Konten lieferten sieben Anmeldungen HTTP 429. Die Prüfungen für parallele Profile und Touch verwenden jetzt eigene Testkonten. Für eine Einzelprüfung der Touch-Bedienung genügt die Playwright-Option `--project chromium-touch --project webkit-touch`.

```bash
uv run --frozen pytest -q tests/test_browser_live.py tests/test_browser_space.py tests/test_ops_unraid.py
uv run --frozen python -m tests.ops_unraid
npm ci
node --test tests/browser_worker.test.mjs
npx playwright install chromium firefox webkit
proof=(docker compose -p chatbob-proof --env-file deploy/preview.env -f compose.yaml --profile browser)
"${proof[@]}" build app browser
"${proof[@]}" up -d --wait --no-build browser
flags=(--pull=never --rm --init --read-only --cap-drop=ALL --security-opt=no-new-privileges:true
  --pids-limit=128 --memory=1g --tmpfs=/tmp:rw,noexec,nosuid,nodev,size=96m,mode=1777
  -v chatbob-proof_browser-bridge:/browser-bridge:ro -e CHATBOB_DATA=/tmp/browser-test)
docker run "${flags[@]}" -i --network=none --no-healthcheck chatbob-proof-web:local python - < tests/ops_interactive.py
docker run "${flags[@]}" -d --name chatbob-proof-ui -p 127.0.0.1:18570:8177 \
  -v "$PWD/tests/ops_interactive.py:/app/isolated_test.py:ro" \
  -e BROWSER_FIXTURE_UI=yes -e CHATBOB_ORIGIN=http://127.0.0.1:18570 \
  chatbob-proof-web:local python /app/isolated_test.py
curl -fsS --retry 8 --retry-connrefused http://127.0.0.1:18570/api/ping
npx playwright test --config tests/interactive.config.ts
docker stop chatbob-proof-ui
"${proof[@]}" down
```

Für die zusätzliche Zeitprüfung die folgende Zeile nach dem ersten Aufruf von `tests/ops_interactive.py` und vor dem Start der Oberflächenprüfung ausführen. Sie benötigt rund 20 Minuten mit durchgehend laufender Docker-Umgebung. Der Test lässt eine Freigabe und eine Socket-Verbindung auslaufen. Ein pausiertes Profil erhält nur Bildabfragen. Ein zweites Profil bleibt durch Mausbewegungen aktiv. Nach fünf beziehungsweise 20 Minuten muss ein neu gestartetes Profil jeweils ohne Anmeldung und ohne Website-Speicher beginnen.

```bash
docker run "${flags[@]}" -i --network=none --no-healthcheck -e BROWSER_FIXTURE_TIMED=yes \
  chatbob-proof-web:local python - < tests/ops_interactive.py
```

Für die Nachrichtenprüfung werden Docker, vollständiges Playwright-Chromium und der freie lokale Port 18571 benötigt. Die Anmeldedaten des Testsystems sind ausschließlich für vorübergehende Tests bestimmt.

```bash
export CHATBOB_CHANNEL_TEST_IMAGE=chatbob-proof-web:local
channels=(docker compose -p chatbob-proof-mail --env-file deploy/preview.env -f tests/ops_channels.compose.yaml)
"${channels[@]}" up -d --wait
node tests/ops_channels.mjs
"${channels[@]}" down
```

## Historischer Prüfstand

Stand 28. Dezember 2026, UTC. Alle Instanzen, Namen, Texte, Dateien, Adressen und Zugangsdaten dieser Prüfungen wurden für den jeweiligen Test erzeugt. Die Prüfung deckt den Betrieb und die zugehörigen Teile der Abnahme ab. Andere Nutzerabläufe und Tests mit echten KI-Diensten sind gesondert zu bewerten.

| Prüfung | Beobachtung |
|---|---|
| Server und Vorlagen | 52 Tests in 71,64 s bestanden, darunter 14 Prüfungen zu Wartung und Wiederherstellung. |
| Weboberfläche | Produktionsbuild erfolgreich. In Chromium 161.0.8219.4 funktionierten TLS, Pfadpräfix, Einladungsfeld, SSO, Kontenverwaltung, Abmeldung, öffentliche Textlinks, Einstellungssuche, Verbrauch und Sicherungsstatus. |
| Unraid-Installer | Zwei Vorlagenprüfungen im obigen Satz enthalten. Zusätzlich 21 Szenarien in einem netzlosen Linux-Container mit simulierten Docker-, curl- und IP-Befehlen bestanden. Kein Zugriff auf einen Unraid-Host. |
| Konfiguration | Compose-Konfiguration mit `.env.example` und Profilen `code` sowie `maintenance` gültig. Ruff prüfte die 17 zugehörigen Python-Module und Testdateien ohne Befund. |

## Lokaler Stand nach 0.8.1 · 30. Dezember 2026

Der Lauf mit [tests/ops_smoke.py](../tests/ops_smoke.py) verwendete auf Docker Desktop ein eigenes Compose-Projekt mit einem temporären Zertifikat, Testkonten und neuen Datenvolumes. Die Docker-Engine meldete zwölf CPUs und rund 31,1 GiB RAM. Der Test nutzte Compose 5.5.1, Chromium 161.0.8219.4, LibreOffice 26.8.3.1 und Tesseract 5.5.0. Im Office-Container war nur die Loopback-Schnittstelle vorhanden.

| Bereich | Tatsächliche Prüfung |
|---|---|
| Ersteinrichtung | Unter HTTPS und dem Präfix `/chatbob` lud der Browser vor der Anmeldung ein einziges JavaScript-Modul mit 437.488 Byte nach dem Entpacken. Der Arbeitsbereich lud erst nach der Anmeldung. Der Hauptteil verkleinerte sich im Vite-Build von 236,09 auf 141,28 kB mit gzip. |
| Excel ohne Modell | Der [Test des ersten Dokuments](../tests/ops_workbook.mjs) lud Kosten.xlsx vor der Einrichtung von Diensten hoch. Nach der Änderung von C3, Speichern und Neuladen zeigte der Vergleich 3.300 € und 3.360 € sowie 150 € und 165 € am richtigen Eingang. Der Browserdownload entsprach byteweise der Antwort für v2. Während der Bearbeitung wurde keine Modellanfrage ausgelöst. |
| Lokale Sprache | [Der Admin-Browsertest](../tests/ops_voice.mjs) gab das interne Ziel ausdrücklich frei. Die Modellliste ordnete `vosk-small` und `espeak-ng` zu. Die deutsche und englische WAV-Datei war abspielbar und im erkannten Text kam das erwartete Schlüsselwort vor. Das Systemmikrofon blieb unbenutzt. |
| Laufende Dienste | WebSocket-Authentifizierung, gestreamte Antworten während eines Office-Ausfalls, Zeitüberschreitung beim Anbieter, PDF-Export, OCR und ein synthetisches Drei-Sekunden-Video wurden geprüft. Für die direkten Audioverbindungen gab es eine Testgegenstelle. |
| Wiederherstellung | Die verschlüsselte Sicherung enthielt Zeitplan und Vergleichsstand für die überwachte Summe. Nach dem Wiederherstellen und Ändern der Eingabe erzeugten zwei Prüfungen genau einen Hinweis. Die Testvolumes wurden danach entfernt. |

Im [Messprotokoll](acceptance-1230/operations.json) steht ein fehlgeschlagener Auftrag. Bei diesem Test antwortete der simulierte Anbieter absichtlich zu spät. Die Wartezeit von 1,094 Sekunden löste die erwartete Fehlermeldung aus. Der erfolgreiche Stream übermittelte bei gestopptem Office-Dienst 131.072 Zeichen in 16 Ereignissen. Der erste Text erschien nach 94 ms, die vollständige Ausgabe nach 1,547 Sekunden. Die Wiederherstellung benötigte 2,906 Sekunden.

Zum Wiederholen die Projektabhängigkeiten und Chromium installieren, den lokalen Docker-Kontext prüfen und im Projektverzeichnis ausführen. Der Test baut die nötigen Images und kann dafür Downloads benötigen.

```powershell
uv run --frozen python -m tests.ops_smoke --with-code --with-voice --report .local/ops-voice-check.json
```

### Prüfung der Windows-Vorschau aus dem ZIP

Für die Paketprüfung wurden die Projektdateien aus dem ZIP entpackt und byteweise mit dem Quellstand verglichen. Der PowerShell-Parser prüfte beide Startskripte. Docker Compose zeigte für den Standardstart, Qwen, Whisper und die Kombination aus beiden jeweils nur die lokale Portbindung `127.0.0.1:8188`, das Präfix `/vorschau` und ein eigenes Datenvolume. Die beiden optionalen Dienste waren nur in den jeweils angeforderten Konfigurationen enthalten.

Der App-Build lief mit lokal zwischengespeicherten Abhängigkeiten. Im schreibgeschützten Container ohne Netzwerk und ohne veröffentlichte Ports lief die Anwendung als Benutzer 10001 mit einem leeren Speicher unter `/tmp`. Die Anwendung meldete sich bereit, verlangte eine Ersteinrichtung und lieferte die Startseite sowie das JavaScript aus. Testimage und entpackte Kopie wurden anschließend entfernt.

| Geprüfter Ordner im Image | Dateien | SHA-256 des Verzeichnisinhalts |
|---|---:|---|
| `/app/server` | 110 | `4555ae657a4025b2fdbc667c7d358a2061b700471eb34c83cf4a274c37f9ca7e` |
| `/app/dist` | 138 | `179309879c3db8a0fed681ffe2cd80208d1c5ce08b290902c56fa750a285c556` |

Für den Vergleich wurden die relativen Pfade mit `/` lexikografisch sortiert und `__pycache__` ausgelassen. In den Gesamtwert gingen je Datei der UTF-8-Pfad, ein Nullbyte und der SHA-256-Wert der Datei in Binärform ein. Die Werte beziehen sich auf diesen lokalen Build. Andere Zeilenenden oder Buildwerkzeuge können andere Werte ergeben.

Die separate [Windows-Vorschau](../README.md#getrennte-vorschau-unter-windows) hat einen eigenen Namen, ein eigenes Datenvolume und den lokalen Port 8188. Der Betriebstest benötigt keine Konten dieser Vorschau.

## Ergänzung vom 29. Dezember 2026

### 0.8.0 mit der Zellmarkierung im Live-Entwurf

Nach den Proxyprüfungen wurde die Markierung der berechneten Summe in der Excel-Vorschau an die Formelzeile angeglichen. Während des Live-Entwurfs lädt der Browser bereits den Editor. Die gespeicherte Datei öffnet er erst nach der Zugriffsprüfung. Der Server blieb unverändert. Wir verglichen die 136 Webdateien und 103 Serverdateien im lokalen Docker-Image direkt mit den Dateien des Produktionsbuilds und den Serverquellen. Alle stimmten überein. Das Web- und das Office-Image liefen nochmals ohne externes Netzwerk mit synthetischen Konten, einer Testgegenstelle auf der Loopback-Adresse und einer frischen Datenbank. Die [Abnahme](ABNAHME.md) nennt die geprüften Abläufe.

Für diesen Vergleich wurde eine eigene Prüfsumme über alle Pfade gebildet. Pro Datei gehen der UTF-8-Pfad ab `dist/` oder `server/`, ein Nullbyte und die 32 Bytes des SHA-256-Dateihashs in alphabetischer Pfadreihenfolge in einen SHA-256-Hash ein. Für Serverquellen wurden CRLF-Zeilenenden zu LF vereinheitlicht und Python-Caches ausgelassen. Die Werte der früheren Tests unten verwenden jeweils das Verfahren der dortigen Prüftreiber.

| Verzeichnis im geprüften Web-Image | Vergleichswert |
|---|---|
| `dist/` | `d1eb7255efd1b1a93b7feb97d8af24dfdc062d79ea3d717531e4683aeb8f2417` |
| `server/` | `45408ec07c1cedd04cbc03953d1b98a1b0ce0f266fdd118b4565aec933ae11bf` |

### 0.8.0 nach den Streamkorrekturen vom 29. Dezember, 17:19 bis 17:24 UTC

Beide Docker-Prüfungen bestanden mit der aktualisierten Weboberfläche und dem korrigierten Server. In beiden laufenden Testcontainern stimmten 103 Serverdateien einschließlich `server/chat.py` und 136 Dateien der Weboberfläche mit dem Arbeitsbaum und einem unabhängigen Vite-Build überein. Die Prüfsummen von Office-Worker, Code-Worker und Nginx-Konfiguration blieben unverändert.

| Prüflauf | Ergebnis |
|---|---|
| [Stacktest](../tests/ops_smoke.py), 17:25:39 UTC | Bei gestopptem Office-Worker kamen 131.072 Zeichen in 17 SSE-Ereignissen nach 1,594 s vollständig an. Das einsekündige Leerlauflimit griff nach 1,11 s. Die Wiederherstellung aus dem verschlüsselten Archiv dauerte 2,578 s. Nach dem Neustart war die alte Sitzung ungültig. Nach erneuter Anmeldung war die Originaldatei bytegleich verfügbar. |
| [Gegenprobe](../tests/proxy_checks.py), 17:27:50 UTC | Nach absichtlicher Trennung setzte der Client die Übertragung ab der letzten Sequenznummer fort und erhielt alle 393.216 Zeichen. Die Übertragung der 93 Ereignisse dauerte insgesamt 14,531 s. Der Browser empfing über WSS 96.000 Byte Stille und beide Testtranskripte. Nach dem Widerruf des API-Zugangs antwortete der Server mit 401. Python und JavaScript ergaben jeweils 42. Nach dem Neustart lieferte Office erneut ein lesbares PDF. |
| [Gezielter Test für T07](../tests/test_chat.py) | Der simulierte Dienst lieferte unmittelbar nacheinander drei Textstücke und pausierte dann. Innerhalb der Prüffrist von 1,5 s war der gesamte bisherige Text bei laufendem Auftrag abrufbar. Nach manuellem Stopp blieb genau dieser Text gespeichert. |

Die Proxyprüfungen verglichen den gesamten Text per HTTP-Client mit dem erwarteten Inhalt. Die Zahl der SSE-Ereignisse kann schwanken, weil mehrere Textstücke gemeinsam eintreffen. Die sechs [Tests der Streamverarbeitung im Client](../web/messageStream.test.ts) bestanden separat. Sie decken unter anderem verspätete Verlaufsantworten, beendete oder geschützte Nachrichten und fehlende oder doppelte Textstücke ab.

| Prüfsumme beider Builds | SHA-256 |
|---|---|
| `server/` | `37f932245a3d3713e0ce6d0590ead6e4ad1fad5b671a2169c5c68aa4e938714c` |
| `server/chat.py` | `64ab45ddb6af422b26cd44033ee0d90a17b8e391492e343f5d0b6c644be27e6d` |
| `dist/` | `3b642a41d10b4a46247157afeedb265980f3d504d182adea441f8ba91cfb1a11` |

Die früheren Läufe von 17:21 und 17:23 UTC verwendeten noch die vorherige Weboberfläche. Der Serverstand war bei allen vier Läufen identisch. Die aktuellen Berichte liegen lokal in `.local/ops080-channel.json` und `.local/proxy080-channel.json`. Die vier temporären Compose-Projekte und ihre zwölf eigenen Image-Tags wurden entfernt. Alle Daten und Gegenstellen waren synthetisch.

### 0.8.0 nach den Korrekturen an Quellen und Dokumenten

Beide Prüfläufe bestanden mit dem Stand vom 29. Dezember 2026 nach 16:55:30 UTC. Er enthält die Änderungen für Quellen ohne Textauszug und für das Anhängen eines Absatzes in Word oder einer Rechenzeile in Excel. Die Stacktests prüfen das Zusammenspiel der Dienste. Die neuen Funktionen selbst haben eigene Tests.

Für jeden Lauf entstand auf Docker Desktop ein eigenes Compose-Projekt mit synthetischen Konten, Dateien und Diensten. Die Prüfungen liefen nacheinander. Beide Builds lieferten dieselben 103 Serverdateien und 136 Dateien der Weboberfläche aus. Die Verzeichnisprüfsummen stimmten mit dem lokalen Servercode und einem unabhängigen Vite-Build überein. Die Boot-API der Gegenprobe meldete `0.8.0`.

| Lauf und Startzeit in UTC | Ergebnis |
|---|---|
| [Stacktest](../tests/ops_smoke.py) unter `/chatbob/`, 16:59:00 | Chromium bestätigte HTTPS, den Pfad und die sichere Anmeldung. WSS ergab 101, fehlende Anmeldung und fremde Herkunft jeweils 403. Für die getrennten Sprachdienste stimmten 32.044 Byte WAV überein. |
| Dateiübertragung und Office | 17.600.044 Byte kamen nach 0,406 s bytegleich zurück. Die 33.600.044 Byte große Datei wurde mit 413 abgewiesen. Die Testarbeitsmappe ergab ein PDF mit 29.538 Byte. Die Texterkennung fand `2400`. Aus dem Testvideo entstanden 96.334 Byte WAV und 242 Byte JPEG. |
| Chat ohne Office | 131.072 Zeichen kamen in 17 SSE-Ereignissen nach 1,516 s vollständig an. Der absichtlich verzögerte Auftrag scheiterte nach 1,078 s am Leerlauflimit. |
| Sicherung und Wiederanlauf | Verschlüsseltes Archiv mit 18.251.830 Byte. Sicherung und Prüfungen einschließlich Offline-Probe dauerten 12,735 s, die Wiederherstellung 2,235 s. Nach dem Neustart waren Datenbank, Referenzen, Schlüsseltresor und Originaldatei intakt. Die alte Sitzung wurde abgewiesen. |
| [Gegenprobe](../tests/proxy_checks.py) unter `/labor/chatbob/`, 17:01:35 | Die direkte WSS-Runde übertrug 4.800 Byte Stille vom Browser zur Gegenstelle und 96.000 Byte zurück. Beide Testtranskripte kamen an. Der widerrufene persönliche API-Zugang ergab 401. |
| Python und JavaScript | Python und JavaScript summierten die drei Eingabewerte jeweils zu 42. Das dauerte 111 ms in Python und 18 ms in JavaScript. Beide Laufzeiten lehnten den Wechsel der Eingabedatei mit 428 und die erneute Verwendung der Freigabe mit 409 ab. |
| Verbindungsabbruch und Office-Neustart | Die Übertragung aller 393.216 Zeichen dauerte mit absichtlicher Trennung und Wiederaufnahme der SSE-Verbindung insgesamt 14,625 s. Nach dem Neustart des Workers war die XLSX-Datei unverändert. Ein unabhängiger PDF-Leser bestätigte zwei Seiten und den erwarteten Text. |

| Komponente | Lokale Image-ID im Stacktest (SHA-256) | Lokale Image-ID in der Gegenprobe (SHA-256) |
|---|---|---|
| Web | `3e1e09987539ba233c95743a541ae8f8c15a14060d846c14518d41b899b674a3` | `14706f3f01ac87098edcf3e394f75710ebf5fc5a3f69b0b6f8d78d96b3a1896c` |
| Office | `b191aafe7c37a40fbe3664929491080ed2438d09da62eb953243b0ac0c1ed124` | `f3b4bfbba23a69adbe044c816ec090ac78c6921ccbee016d30a513cd776a833c` |
| Code | `5909142ad4414407dbebe0b4568a679ea1015bceaa77b6deabb3c9f62432390f` | `636fac2394a1f0c6ce8de9e1f3e39befa30a3500f5bfa36a037d170428fa3126` |

- `server/` hat den SHA-256-Wert `6cade29ca8b3e382565474b65eff6a6097874c0aa2e03dbadf6aaeaff5a2097a`.
- `dist/` hat den SHA-256-Wert `7155823b20b5d41497706b4ef315b1f867182431c0d6bacd2421839f9b6ec0c9`.

Office-Worker, Code-Worker und Nginx-Konfiguration hatten dieselben Prüfsummen wie im früheren Lauf um 16:49:54 UTC. Die Messberichte liegen lokal in `.local/ops080-final.json` und `.local/proxy080-final.json`. Nach Abschluss blieben keine Container, Volumes, Netzwerke oder Image-Tags dieser beiden Projekte zurück. Die folgenden Abschnitte erläutern den Prüfablauf und seine Grenzen.

### Erste Prüfläufe von 0.8.0 unter Docker Desktop

Diese beiden Messungen stammen aus der Zeit vor den Korrekturen für Quellenverweise ohne Auszug und für das Anhängen eines Word-Absatzes oder einer Excel-Rechenzeile. Die Prüfsummen in diesem Abschnitt gelten ausschließlich für die jeweils angegebenen Zwischenstände.

Der [Stacktest](../tests/ops_smoke.py) startete um 16:47:09 UTC auf dem lokalen Linux-Backend von Docker Desktop 29.8.0 mit Compose 5.5.1. Die Engine hatte zwölf logische CPUs und rund 31,1 GiB RAM. Der reguläre Build mit vorhandenem Cache dauerte 20,61 Sekunden. Die fünf Dienste erreichten den Startzustand in 21,36 Sekunden. Auf dem Rechner liefen weitere Prüfungen. Die Zeiten sind Einzelmessungen.

Die App und die synthetische Gegenstelle nutzten ein internes Netzwerk. Office und Code liefen ohne Docker-Netzwerk. Die Dienste liefen als UID 10001 mit schreibgeschütztem Root-Dateisystem und ohne Linux-Capabilities. Die veröffentlichten Ports waren an die lokale Loopback-Adresse gebunden. Chromium akzeptierte im Testprofil das temporäre Zertifikat über eine gezielte Freigabe seines öffentlichen Schlüssels. Der Zertifikatsspeicher des Systems blieb unverändert.

| Bereich unter `/chatbob/` | Beobachtung |
|---|---|
| Browser und Anmeldung | Chromium 161.0.8219.4 erkannte einen sicheren Kontext, die Medien-API und das Skript unter dem Präfix. Der Sitzungscookie hatte `Secure`, `HttpOnly`, `SameSite=Strict` und den passenden Pfad. Fremde Herkunft und browserseitig als seitenübergreifend gekennzeichnete Anfragen ergaben 403. Nach Ersteinrichtung gab der Einrichtungsbefehl keinen Code mehr aus. |
| WebSocket und Sprache | Die angemeldete WSS-Verbindung ergab 101. Fehlende Anmeldung und fremde Herkunft ergaben 403, ein ungültiges Einmalticket 428. Ein normaler HTTP-Endpunkt blieb bei 200. Die separaten simulierten Sprachdienste erhielten 32.044 Byte WAV mit Stille, bestätigten das Testtranskript und lieferten bytegleiches Audio. |
| Dateien | Upload und bytegleicher Download von 17.600.044 Byte WAV über HTTPS dauerten 0,469 Sekunden. 33.600.044 Byte wurden mit 413 abgewiesen. Die Testarbeitsmappe ergab 29.538 Byte PDF in 0,671 Sekunden. Die Texterkennung fand `2400` in 0,187 Sekunden. |
| Worker | Office und Code beantworteten die Statusprüfung. Aus drei Sekunden künstlichem Video entstanden über den Office-Socket 96.334 Byte WAV mit einem Kanal und 16 kHz sowie 242 Byte JPEG. Nach dem gezielten Stopp des Testworkers zeigte die Verwaltung `offline`, der PDF-Export lieferte 503. |
| Chat bei gestopptem Office | 131.072 Zeichen in 15 SSE-Ereignissen. Erster Text nach 0,093 Sekunden, vollständiger Solltext nach 1,531 Sekunden. Beim zweiten Auftrag erkannte die Anwendung nach 1,047 Sekunden die provozierte Überschreitung des einsekündigen Leerlauflimits. Die Verwaltung zählte einen abgeschlossenen und einen fehlgeschlagenen Testauftrag. |
| Sicherung und Wiederanlauf | Verschlüsseltes Archiv mit 18.251.830 Byte. Sicherung, Verifikation, getrennter Schlüsseltresor, Berechtigungsstand und Offline-Probe dauerten zusammen 12,11 Sekunden. Nach Stopp der App dauerte das Einspielen in ein neues Datenverzeichnis 2,422 Sekunden. SQLite 3.46.1 mit Schema 3 meldete intakte Daten, Referenzen und Schlüssel. Der Neustart wies die alte Sitzung mit 401 ab. Nach erneuter Anmeldung entsprach die Arbeitsmappe bytegenau dem Original. Die Verwaltung zeigte den wiederhergestellten Sicherungsstand. |

Die erste Probe lief mit den folgenden lokalen Image-IDs. In der Testinstanz stimmten alle 103 Serverdateien mit dem Arbeitsstand und alle 136 Dateien der Webausgabe mit einem getrennten lokalen Vite-Build überein. Verzeichnishashes verwenden je Datei den relativen Pfad in lexikografischer Reihenfolge mit Schrägstrichen in UTF-8, ein Nullbyte und den binären SHA-256-Wert des Inhalts. In den ausgelieferten Verzeichnissen fanden sich keine der geprüften lokalen Konfigurationsdateien, Schlüssel, Sicherungen oder Datenbanken.

| Geprüfter Bestandteil | SHA-256 |
|---|---|
| Web-Image im Stacktest | `51fe7ae8f1aadea45b1134accbe9ee6675319932814624556679b83349c0adfa` |
| Office-Image im Stacktest | `c0eccb1cde8d33bb96ce6aab38cc0ae92aa9604c29e4ffccc47b5ce2d888a996` |
| Code-Image im Stacktest | `6a8884904841d5cb56123ae62ee30121756e45006073cedc042c2304ce5cc69b` |
| Serververzeichnis | `c545f1d9729a8723f01586001df802a1286e189a0d0aa1e25f1001d696ff4dc1` |
| Webausgabe | `973baa31d47fad42652f97198f1682e9217cb8218d688dd389b922850a7790ec` |

Der lokale Bericht `.local/ops080.json` enthält die Messwerte. Für eine Wiederholung einen freien Berichtsnamen angeben.

```sh
uv run --offline --frozen python -m tests.ops_smoke --with-code --report .local/ops080.json
```

#### Gegenprobe mit direktem Audio und Code

Der [erweiterte Proxylauf](../tests/proxy_checks.py) startete um 16:49:54 UTC in einem zweiten frischen Projekt. Die Anwendung meldete über die Boot-API Version **0.8.0**. Nach dem ersten Build hatten sich `web/Grid.tsx` und `web/grid.css` geändert. Der zweite Build enthielt die aktualisierte Weboberfläche. Seine 136 ausgelieferten Dateien stimmten mit einem erneuten unabhängigen Vite-Build überein. Alle 103 Serverdateien waren gegenüber dem ersten Lauf unverändert. Die Sicherungsprobe oben bezieht sich auf den ersten Build.

Die drei regulären Dockerfiles liefen nacheinander mit neuen Test-Tags. Der Test prüfte die Image-IDs vor dem Start und an den gestarteten Containern. App und Worker verwendeten den ausgelieferten Code direkt aus den Images. Nur die simulierte Gegenstelle erhielt ihr Testskript. Office und Code sahen jeweils ausschließlich die Loopback-Schnittstelle. Nginx 1.30.9, Python 3.12.16, Wasmtime 52.0.1, LibreOffice 26.8.3.1, Tesseract 5.5.0 und FFmpeg 7.1.6 kamen zum Einsatz.

| Bereich unter `/labor/chatbob/` | Beobachtung |
|---|---|
| Pfad und Anmeldung | Auch bei falschen weitergereichten Host- und Protokollangaben blieb das Weiterleitungsziel `/labor/chatbob/`. Außerhalb des Präfixes antwortete `/api/ping` mit 404. Chromium prüfte Skripte und Anmeldung im sicheren Kontext. |
| Persönliche API | Erstellung eines auf ein lokales Modell und Chat beschränkten Zugangs, einmalige Anzeige, Abfrage der Rechte ohne Cookie und Widerruf in Chromium. Nach dem Widerruf ergab der nächste Zugriff 401. |
| Direktes Audio über WSS | Der Browser übertrug 4.800 Byte PCM-Stille über den HTTPS-Proxy. Die Gegenstelle prüfte die Bytes und die Sitzung ohne Werkzeuge. Beide finalen Testtranskripte und 96.000 Byte Stille kamen im Browser an. Auf die Wiedergabebestätigung folgte das Ende der Gesprächsrunde. |
| Code-Arbeitsbereich | Derselbe freigegebene Text mit den Zahlen 10, 12 und 20 ergab in Python nach 125 ms und in JavaScript nach 18 ms jeweils 42. Eine geänderte Dateiauswahl scheiterte in beiden Fällen mit 428, die erneute Verwendung derselben Freigabe mit 409. |
| Lange Antwort mit Neuverbindung | Bei gestopptem Office-Worker kam der erste Text nach 0,110 Sekunden. Nach absichtlicher Trennung und Wiederaufnahme ab der Sequenznummer waren alle 393.216 Zeichen in 14,594 Sekunden korrekt zusammengesetzt. 96 SSE-Ereignisse enthielten 93 Textfortsetzungen. Die anschließende Abfrage stimmte mit dem Solltext überein. Das separate Leerlauflimit griff nach 1,062 Sekunden. |
| Wiederanlauf Office | Nach Stopp antwortete der PDF-Export mit 503. Nach dem Neustart meldete der Worker `ok`. Die XLSX-Datei blieb bytegleich, ein unabhängiger PDF-Leser bestätigte zwei Seiten und die erwarteten Begriffe „Speicher“ und „Netzwerk“. |

| Geprüfter Bestandteil der Gegenprobe | SHA-256 |
|---|---|
| Web-Image | `4b04d84669b9cdd2800a56c5573021aa2f6404325537d5204a0d5f94834c20ae` |
| Office-Image | `adf1612eea62320a2c4907535573e675c433e18740d538d8a8c3e60f62e19913` |
| Code-Image | `de0d5f3767a686dcee351713a2c1bd848372470edcefe884a8d6987781e434b8` |
| Nginx-Image beider Läufe | `83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce` |
| Webausgabe | `8467d037a85e1192643f30882b0630db24ab6b0166420cdac5092e326fc10704` |
| Office-Worker | `0eeec51cb8b20a2b7bc48fb87ddef38148d809843cabeb8288b5c6ba49073804` |
| Code-Worker | `c45e8386a0d29cd56c09f8c677090377b52a5df81bbaa13491e17f44606f112e` |
| Nginx-Konfiguration | `0caedc43416e8b45e66c755cd1bc634d1a3d8785f37b245a6f385f10c8c0eff0` |

Zur Wiederholung die Ports 18435 und 18436 freihalten. Für die Images `chatbob-ops-web`, `chatbob-ops-office` und `chatbob-ops-code` denselben neuen, freien Tag mit Versionspräfix `0.8.0-` verwenden. Die jeweiligen vollständigen lokalen Image-IDs mit `sha256:` aus Docker übernehmen. Die folgenden Variablen stehen für diesen Tag und die drei überprüften IDs.

```powershell
uv run --offline --frozen python -m tests.proxy_checks --image-tag $tag --web-id $web --office-id $office --code-id $code
```

Der lokale Bericht der Gegenprobe liegt unter `.local/proxy080.json`. Beide Prüfprojekte wurden entfernt. Die Kontrolle ergab je null Container, Volumes und Netzwerke. Die sechs eigens angelegten Image-Tags wurden entfernt. Die Probe betraf weder einen Unraid-Host noch produktive Daten. Die simulierten Dienste prüften Übertragung, Anmeldung und Ablauf. Spracherkennung mit echten Stimmen, Mikrofonhardware, hörbare Wiedergabe und externe KI-Dienste bleiben außerhalb dieses Tests.

### Lokaler Release-Kandidat 0.7.0

Die beiden regulären Dockerfiles erzeugten für Linux auf AMD64 die folgenden Testimages. RC1 und RC2 liefen jeweils mit demselben geprüften Office-Image in einem eigenen temporären Compose-Projekt unter Benutzer 10001 mit schreibgeschütztem Root-Dateisystem, ohne Netzwerk und ohne veröffentlichte Ports. Die App nutzte den Unix-Socket des Office-Prozesses im eigens dafür angelegten Volume. Nach jeder Prüfung wurden die Container und ihre beiden Testvolumes entfernt.

| Image | Lokale Image-ID |
|---|---|
| App RC1 | `sha256:4acc4608b8158a95ef3eea5a6aab31ad787e684313dff14ec80bbdfe79a74048` |
| App RC2 | `sha256:1b003cd055c2fd8b5d7bdb73e08f7b1a64f8d3448ef5603460b640759d7c68f3` |
| Office | `sha256:566036a937d502f59fe66d4a72b6505e30df8ca6ac7ec5d38b996affc96110be` |

| Prüfung | Beobachtung |
|---|---|
| Start und Datentrennung | Beide Healthchecks erfolgreich. Die lokale Boot-Antwort meldete 0.7.0, Ersteinrichtung offen, Office verfügbar und keine angemeldete Person. Der Test prüfte die Mindestlänge des Einrichtungscodes ohne Ausgabe des Codes. |
| Linux-Serverregression | **997 bestanden, 12 optional übersprungen.** Der erste Lauf umfasste 959 bestandene Tests in 317,90 s. Alle 38 Fälle aus den zunächst ausgelassenen Unterordnern für Zeichenfläche und 3D-Modelle, Ereignisse sowie Einstellungen bestanden mit demselben Testimage in 12,21 s. Der vollständige Abgleich über `pytest --collect-only -q` ergab unter Linux und Windows dieselben 1.009 Testkennungen einschließlich aller Parameter. |
| Dokumente, OCR und Ton | Die App las die Zahl 4711 aus dem PDF einer erzeugten DOCX-Datei und aus einer PNG-Testgrafik. Der Worker wandelte 8.000 Abtastwerte einer Sekunde Stille in 16.000 Abtastwerte um. Deutsches Tesseract-Sprachpaket verfügbar. |
| Video und Texterkennung | Im gesonderten [Videotest](../tests/test_av_ocr.py) erkannte der lokale Office-Worker 4711 und 385 in zwei synthetischen Videobildern. Die Vorschau entsprach den übernommenen Einträgen. Der Verbrauch blieb leer. Für diese Probe verwies der Testadapter im Arbeitsspeicher auf das obige Office-Image. |
| Oberfläche und Ressourcen | Je 348 Tests in 29 Dateien bestanden beim Linux-Build von RC1 sowie beim getrennten lokalen Build von RC2. Alle 136 Dateien der jeweiligen Webausgabe stimmten bytegenau mit `/app/dist` des zugehörigen Images überein. Alle fünf Dateien aus `public/` wurden zusätzlich mit dem Quellverzeichnis abgeglichen. |
| Betrieb und Installation | Elf Prüfungen der Versionsangaben, Browserdateien und Komponentenliste sowie 21 netzlose Installationsszenarien mit simulierten Befehlen bestanden. Compose akzeptierte die Profile `code` und `maintenance`. Alle zwölf Shell-Abschnitte des Workflows bestanden die Syntaxprüfung. |
| Upgrade und Rückweg | [T27 mit 0.6.1 und 0.7.0](UPGRADE-CHECKS.md#linux-probe-von-061-auf-070-am-29-dezember-2026) bestand für beide App-Images einschließlich jeweils vier Wiederherstellungen. |

Der netzlose Testcontainer kombinierte die Python-Laufzeit der App mit den Medienprogrammen aus dem Office-Image. Er erhielt die Serverquellen, Tests und Testabhängigkeiten über die Standardeingabe. Ausgelassen wurden zehn explizit zuschaltbare externe Anbietertests sowie je eine Prüfung mit eigenem Sprachdienst und zusätzlichem OCR-Container. Die gesondert bestandene Video-OCR zählt daher separat.

**Gegenprobe nach Aktualisierung der Oberfläche.** RC2 startete aus `/app` und bestand erneut die Start-, Office- und Wiederherstellungsprüfungen. Seine 98 Serverdateien und der Office-Worker stimmten mit dem Quellstand überein. Der unabhängige Vite-Build unter Windows und das unter Linux gebaute App-Image lieferten dieselbe SHA-256-Prüfsumme für die Webausgabe von RC2, `15e9fdc7485db15e04c0f7773536b7ce0674503e238b5b3d5a61e988cf570931`. Die Berechnung verwendet für jede Datei den lexikografisch sortierten Pfad ab `dist/` in UTF-8 mit Schrägstrichen, ein Nullbyte und die 32 Bytes der SHA-256-Dateiprüfsumme. Der SHA-256-Hash über alle so verketteten Einträge erfasst auch geänderte Dateinamen.

Vite meldete für RC2 ein Einstiegsskript von 672 kB nach der Minimierung und 223 kB mit Gzip. Der Testclient im App-Image wies auf die künftige Ablösung von `httpx` durch `httpx2` hin. Das Image enthält nur die Laufzeitabhängigkeiten. Die Testumgebung ergänzt die Entwicklungsabhängigkeiten.

### Verwaltung, mobile Ansicht und Anbieterfehler

Der [Browserlauf mit Pfadpräfix](../tests/operations/operations.spec.ts) verwendete Chromium mit 1.440 × 900 und 390 × 844 CSS-Pixeln. Beide Fälle bestanden in insgesamt 11,1 Sekunden. Ein lokaler Testserver unter `/labor/arbeitsraum/` enthielt nur synthetische Konten, Modelle und Aufträge. Der Test untersagte fremde Ziele. Die Bildschirmfotos enthalten simulierte Speicher- und Prozesswerte aus der [Testvorrichtung](../tests/operations/ui_server.py). Messungen zum Ressourcenbedarf stehen getrennt im [Betriebsbericht](OPERATIONS.md#reproduzierbare-probe-und-messung).

- **Anmeldung und Modellrechte.** Die Vorschau zeigt eine interne Verbindung und die Modellfreigabe über die Gruppe Redaktion. Die Kontenansicht belegt, aus welcher Gruppe und welcher Verbindungsfreigabe die Nutzung folgt.
- **Diagnose und Daten.** Die Codesuche fand eine synthetische Ratenbegrenzung. Im heruntergeladenen Diagnosebericht blieben Quelle und Kategorie erhalten. Der Supportcode fehlte wie vorgesehen. Die Löschvorschau erfasste bei einer Verkürzung von 14 auf 7 Tage genau einen zusätzlichen Entwurf. Nach Verwerfen zeigte die Oberfläche wieder 14 Tage. Die mobile Tabelle kam ohne horizontales Scrollen aus.
- **Persönlicher API-Zugang.** Ein einmalig angezeigter Schlüssel erlaubte nur ein lokales Modell. Der Abruf von `GET api/v1/scope` bestätigte die lokale Beschränkung, nach Widerruf folgte HTTP 401. Während der Schlüsselausgabe waren Bildschirmfotos und Aufzeichnungen ausgeschaltet.
- **Mobile Installation.** Chromium erkannte Manifest, beide Symbole, Startadresse und Geltungsbereich unter dem Präfix und meldete keine Installierbarkeitsfehler. Der mobile Browser berücksichtigte 24 Pixel simulierten oberen Sicherheitsabstand. Ohne aktive Push-Einrichtung war kein Service Worker registriert. Eine Installation auf einem echten Smartphone, das Verhalten der Systemtastatur und der Start aus dem Home-Bildschirm sind gesonderte Praxistests.
- **T25.** Der [Fehler- und Rotationstest](../tests/test_provider_failures.py) verwendete eine serielle lokale HTTP-Gegenstelle auf Port 18446. Nach HTTP 401 wurde der Schlüssel ersetzt. Die alte Vorschau und ein Schreibversuch auf der alten Version wurden abgewiesen. Auf HTTP 403, HTTP 429 und eine unterbrochene Antwort mit Lesezeitüberschreitung folgte eine erfolgreiche manuell ausgelöste Probe. Fünf eingehende Aufrufe, vier gezielt auffindbare, bereinigte Fehler und fünf konservative Buchungen. Kein Klartextschlüssel in den geprüften Katalog-, Diagnose- und Exportdaten, im Testprotokoll oder in den SQLite-Dateien. Der Test kann Protokolle fremder Dienste und physische Datenträgerspuren außerhalb dieser Dateien nicht beurteilen.

| Ansicht | Desktop | Smartphone |
|---|---|---|
| Anmeldung ohne ausgefüllte Felder | [Desktop](screens/operations/desktop-login.png) | [Mobil](screens/operations/mobile-login.png) |
| Anbieter und Modellfreigabe | [Desktop](screens/operations/desktop-connections.png) | [Mobil](screens/operations/mobile-connections.png) |
| Gruppenrechte und Modellvorgabe | [Desktop](screens/operations/desktop-group.png) | [Mobil](screens/operations/mobile-group.png) |
| Wirksame Rechte und Herkunft | [Desktop](screens/operations/desktop-rights.png) | [Mobil](screens/operations/mobile-rights.png) |
| Betriebszustand mit synthetischen Kapazitätswerten | [Desktop](screens/operations/desktop-health.png) | [Mobil](screens/operations/mobile-health.png) |
| Vorschau einer verkürzten Frist | [Desktop](screens/operations/desktop-retention.png) | [Mobil](screens/operations/mobile-retention.png) |
| Datenschutz und Export | [Desktop](screens/operations/desktop-privacy.png) | [Mobil](screens/operations/mobile-privacy.png) |
| API-Zugang vor Schlüsselerstellung | [Desktop](screens/operations/desktop-api.png) | [Mobil](screens/operations/mobile-api.png) |
| Aufgaben und Wiederholungen | [Desktop](screens/operations/desktop-tasks.png) | [Mobil](screens/operations/mobile-tasks.png) |

Die neuen Serverfälle liefen zusammen mit den bisherigen Konto-, Rollen-, API-, Aufgaben- und Exportprüfungen in getrennten Testgruppen. Ein Kompatibilitätslauf mit 100 Serverfällen dauerte 43,74 Sekunden. Der eigene T25-Lauf zusammen mit Katalog-, Komponenten- und Diagnosefällen bestand 32 Prüfungen in 10,89 Sekunden. Die Gruppen überschneiden sich.

Mit demselben Funktionsstand bestanden die sieben bestehenden [Einstellungsfälle](../tests/settings/profile.spec.ts), acht [Verwaltungsfälle](../tests/adminreview/access.spec.ts) und acht [Anbieterfälle](PROVIDER-CHECKS.md#reproduzierbare-lokale-prüfung). Zusammen mit den beiden Abläufen unter dem Pfadpräfix sind das 25 Browserfälle. Die Prüfung umfasst keine externe Modellanfrage.

Zum Wiederholen die lokalen Abhängigkeiten installieren. Der Browsertest benötigt Playwright Chromium und Port 18445. Alternativ lässt sich mit `CHATBOB_TEST_OPS_PORT` einer der Ports 18447, 18448 oder 18449 wählen. Die optionale Variable `CHATBOB_OPS_SHOTS=1` schreibt die abgebildeten Dateien neu. Ohne diese Variable verändert der Lauf keine Dokumentationsbilder.

~~~powershell
uv run --offline --frozen pytest -q tests/test_provider_failures.py tests/test_ops_diagnostics.py tests/test_platform_api.py tests/test_ops_components.py
.\node_modules\.bin\vite.cmd build --outDir .local/operations-ui/dist
.\node_modules\.bin\playwright.cmd test --config tests/operations/playwright.config.ts
~~~

### T09 · Kontext, Zeitfenster und Kosten

Im kombinierten Serverlauf mit Chat, Quoten, Betriebsdaten, Anbietern, Sprache, Werkzeugen und Medien bestanden 153 Tests in 76,18 Sekunden. Eine zusätzliche Sprachprüfung benötigt einen optionalen Sprachcontainer und wurde ausgelassen. Im Browser bestanden alle sechs Desktop- und Mobilfälle für Administration, Kontingente und Vorlagenübertragung unter dem Pfadpräfix.

Die [14 Serverfälle](../tests/test_ops_capacity.py) decken die Ablehnung eines Vergleichs bei nur einem freien Konto-, Gruppen- oder Verbindungsplatz, die gemeinsame Warnschwelle, eine laufende Preisänderung und die Zeitgrenze im UTC-Fenster ab. Eine Reservierung blieb beim Wechsel ins nächste Fenster erhalten. Ein mehrfacher Abschluss führte zu einer einzigen Buchung. Negativwerte und unvollständige Tokenmeldungen erzeugten keine Gutschrift.

Ein Test mit einem Limit von 0,30 EUR reservierte erst 0,10 EUR. Die restlichen 0,20 EUR reichten für genau 200 weitere Tokens zu 1.000 EUR je Million. 201 Tokens wurden abgelehnt. Ein aktiver EUR-Auftrag sperrte einen kostenpflichtigen USD-Auftrag bei gemeinsamem Gruppenbudget. Nach Abbruch vor dem Versand ließ sich USD wieder wählen. Ein kostenloses Modell war unabhängig von seiner Währung verfügbar. Ohne gemeinsames Geldlimit ließen sich die einzeln begrenzten Modelle vergleichen. Die Betriebsansicht stellte EUR und USD getrennt dar.

Ein HTTP-Testserver auf Port 18446 erhielt drei lokale Abrufe nacheinander. Von den ursprünglichen fünf Aufrufen wurden zwei vor dem Versand gestrichen, einer durch Abbruch und einer nach Ablauf der Wartezeit. Die verbleibenden Aufrufe behielten ihre Reihenfolge. Die Messung endete mit null offenen und null aktiven Abrufen.

Die [Browserfälle](../tests/operations/quota.spec.ts) verwendeten einen synthetischen Modelladapter bei 390 und 1440 Pixeln Breite. Nach einem Kontextfehler blieben Text und Anhang auch nach Neuladen erhalten. Der Modellparameterdialog ließ sich direkt öffnen. Beim Preisfehler startete keine Übertragung. Beim Nachrichtenlimit entsprach die angezeigte Zeit der UTC-Grenze in der Zeitzone Europe/Berlin. Die mobile Variante prüfte zusätzlich die Währungsangabe am gesperrten Auftrag, ein kostenloses Modell und die gruppierte Anzeige im Verwaltungsbereich.

### Ressourcen des Webprozesses

Ein [Messlauf](../tests/operations/measure.py) am 29. Dezember 2026 unter Windows mit Python 3.12.14 und SQLite 3.53.1 verarbeitete 24 einzelne Testfragen mit Planung, Versand und Abfrage des Ergebnisses sowie vier TXT-Dateien mit zusammen 32 KiB. Testclient und App liefen im selben Python-Prozess. Der Testadapter erzeugte die Antworten lokal. Es gab null Netzwerkzugriffe der Modellwarteschlange. Die Messung umfasst weder Browser noch Modellserver, GPU oder Office-Worker. Die Spitzenmessung erfasst auch den Start und die Anmeldung des Testkontos.

| Größe | Beobachtung |
|---|---|
| Laufzeit der 24 Anfragen einschließlich Uploads | 2,11 s |
| CPU-Zeit und mittlere Auslastung | 0,969 s und 45,91 % eines logischen Kerns |
| Prozess-RAM vor und nach den Anfragen | 121,7 MiB und 122,5 MiB |
| Bisherige RAM-Spitze des Prozesses | 183,4 MiB |
| SQLite einschließlich Begleitdateien | 504 KiB vor und 740 KiB nach der Serie |

Die Werte sind eine einzelne lokale Beobachtung. Dateisystem, Cache und parallele Last auf dem Testrechner beeinflussen die Messung. Die folgenden Befehle erzeugen jeweils frische Testdaten.

~~~powershell
uv run --offline --frozen python -B -m tests.operations.measure
uv run --offline --frozen pytest -q tests/test_ops_capacity.py tests/test_limits.py tests/test_output_budget.py
.\node_modules\.bin\vite.cmd build --outDir .local/operations-ui/dist
.\node_modules\.bin\playwright.cmd test --config tests/operations/playwright.config.ts
~~~

### Linux- und Release-Prüfungen

Der [Release-Workflow](../.github/workflows/release.yml) bindet die Python- und Web-Abhängigkeiten über die Sperrdateien. Der Versionsvergleich umfasst Paketdateien, Boot-Antwort und beide DockerMan-Vorlagen. Für die Videotests stellt der Linux-Lauf FFmpeg bereit. Der optionale zusätzliche OCR-Test benötigt einen eigenen Zugriff auf einen isolierten Office-Testcontainer. Die normalen Release-Prüfungen benötigen keinen echten Modellzugang.

Der [Dateiabgleich](../tests/ops_assets.py) prüft den Vite-Build und anschließend die aus dem gebauten App-Image kopierten Dateien. Er vergleicht alle Dateien aus `public/` bytegenau, prüft Manifest und Symbole sowie die relativen Pfade der Startseite, Skripte, Stylesheets und ihrer Dateiverweise. Ein gültiger Name allein reicht bei einer veralteten Datei nicht aus. Die [Gegenproben](../tests/test_ops_assets.py) verändern einen Worker, entfernen einzelne Abhängigkeiten und simulieren einen falschen Basispfad.

Nach dem Start beider Dienste nutzt die [Brückenprobe](../tests/ops_office_release.py) den Unix-Socket der App. Sie prüft eine Kennzahl in einem aus DOCX erzeugten PDF, erkennt die Zahl in einer synthetischen Testgrafik und wandelt eine Sekunde Stille von 8 auf 16 kHz um. Der Aufruf legt kein Konto und keinen Dateieintrag an. Die getrennte Installation über [DockerMan](UNRAID.md) wird mit simulierten Befehlen geprüft.

Zum Wiederholen nach `npm run build` im Projektverzeichnis ausführen. Für die letzte Zeile ist eine lokale Docker-Engine mit dem im Test festgelegten Python-Basisimage erforderlich.

~~~sh
uv run --offline --frozen python -m tests.ops_assets dist
uv run --offline --frozen pytest -q tests/test_ops_assets.py tests/test_ops_unraid.py tests/test_ops_components.py
uv run --offline --frozen python -m tests.ops_unraid
~~~

### Weitere getrennte Prüfungen

Nach Aufnahme der [Daten- und Zustandsmatrix](DATA.md) und der erweiterten [Rollenprüfung](ACCOUNTS.md) bestanden 70 Serverprüfungen zu Aufbewahrung, Export, Betrieb, Konten, Aufgaben und Bibliothek sowie ein gesonderter Lauf mit 25 Konten- und Gruppentests. Die Läufe überschneiden sich. Im abschließenden Browserlauf zur Verwaltung bestanden acht Fälle in 13,9 Sekunden. Zu den neuen Fällen gehörten die Löschvorschau mit Abbruch, der bestätigte Aktivitätsexport und die Herkunft einer Modellfreigabe.

Auf einem getrennten lokalen Datenverzeichnis bestanden 26 Serverprüfungen in 13,86 Sekunden. Enthalten sind drei Netzwerkfälle in [test_ops_egress.py](../tests/test_ops_egress.py), sechs Diagnosefälle in [test_ops_diagnostics.py](../tests/test_ops_diagnostics.py) und die Regressionen zu Betriebsansicht, Berechtigungen, Anmeldung und Chat. Im [Browserlauf zur Verwaltung](../tests/adminreview/access.spec.ts) bestanden sechs Fälle in 11,0 Sekunden. Die Betriebsansicht zeigte auch bei 360 Pixel Breite keine über die Seite hinausragenden Inhalte. Der Test öffnete die heruntergeladene Diagnosedatei und kontrollierte, dass weder Namen und E-Mail-Adressen noch die markierte Suchzeile, der Supportcode oder interne Kennungen enthalten waren.

Für **T21** zählte eine lokale HTTP-Gegenstelle auf `127.0.0.1:18446` angenommene TCP-Verbindungen und beobachtete die tatsächlich eingehenden Anfragepfade. Die erlaubte Kontrolle zeigte genau drei Zugriffe für Chat, Einbettungen und Neusortierung. Der simulierte Weiterleiter war als weiterleitende interne Verbindung hinterlegt. Nach dem Wechsel eines bereits genutzten Projekts zu **Nur lokal** ergaben Zugriffe auf Titel, Zusammenfassung, Bilderkennung, Sprachaufnahme und -ausgabe, semantische Suche sowie alte Freigaben zum Neuaufbau des Index zusammen null neue Verbindungen. Die lokale Textsuche und der lokale Indexaufbau blieben nutzbar. Eine Bildvorschau lieferte PNG, ein fehlender Office-Socket lieferte HTTP 503 mit auffindbarem Supportcode. Die nächste Textfrage erreichte ausschließlich das lokale Modell.

Ein ausgefallener Titelhelfer erhielt nur den ausdrücklich bestätigten Versuch. Erst mit einer neuen Freigabe wurde er nach seiner Rückkehr erneut angesprochen. Ein Wechsel zu einem weiterleitenden Ziel zwischen Einreihung und Versand blockierte noch vor dem Verbindungsaufbau. Ebenso unterblieb die Weitergabe eines Testzugangs nach einer HTTP-Weiterleitung oder einer geänderten Adressauflösung. Die Netzwerkfälle sind mit einem Worker seriell auszuführen. Testgrenze bleibt die lokale Schnittstelle der Anwendung. Die Gegenstelle erzeugt kein öffentliches HTTPS und ersetzt keine Aufzeichnung des Netzwerkverkehrs einer produktiven Installation.

## Erneut prüfen

Im Projektstamm nach Installation der Voraussetzungen aus der [Betriebsanleitung](OPERATIONS.md) ausführen. Docker und ein passendes Playwright-Chromium müssen lokal bereitstehen. Für den Build und die Beschaffung fehlender Abhängigkeiten ist Internetzugriff erforderlich. Die Tests benötigen keinen externen Modellserver.

```sh
uv run --frozen pytest -q tests/test_ops_egress.py tests/test_ops_diagnostics.py tests/test_ops_monitor.py tests/test_accounts_admin.py tests/test_auth.py tests/test_chat.py
uv run --frozen pytest -q tests/test_retention.py tests/test_account_roles.py tests/test_account_invitations.py tests/test_account_revisions.py tests/test_task_projects.py tests/test_library.py
npm run build -- --outDir .local/adminreview-ui/dist
npx --no-install playwright test --config tests/adminreview/playwright.config.ts
uv run --frozen pytest -q tests/test_accounts.py tests/test_accounts_admin.py tests/test_auth.py tests/test_ops_restore.py tests/test_links.py tests/test_oidc.py tests/test_ops_monitor.py tests/test_ops_unraid.py
npm run build -- --outDir .local/ops-dist
uv run --frozen python -m tests.oidc_browser --frontend .local/ops-dist
uv run --frozen python -m tests.ops_unraid
uv run --frozen python -m tests.ops_smoke --with-code --report .local/ops-release.json
```

Für einen weiteren Docker-Lauf einen neuen Berichtsnamen wählen. Das Programm überschreibt keine vorhandenen Berichte. Es erzeugt ein eigenes Compose-Projekt mit zufälligem Namen, privaten Volumes, interner Netzwerkumgebung, zufälligen Loopback-Ports und einem temporären TLS-Zertifikat. Es entfernt anschließend die Test-Container, Test-Volumes und selbst erstellten Projektimages. Die Browserprobe nutzt eine unabhängige lokale TLS-Instanz und einen synthetischen OpenID-Connect-Anbieter.

## Prüfschritte und Ergebnisse

| Bezug | Ausgangsdaten und Schritte | Erwartet | Beobachtet |
|---|---|---|---|
| T01 | Leere Instanz ohne und mit verschlüsselter Anbieter-Vorbelegung. Setup ohne Berechtigung versuchen, ersten Admin einrichten, weiteres Konto registrieren. | Einmalige Einrichtung, ausstehendes Konto ohne nutzbare Verwaltung oder Katalog. | Fehlender Code 403, Wiederholung 409, geschützte Funktionen 403. Setup-Befehl nach Einrichtung gesperrt. Kein Schlüssel in Konsolentext oder anonymen Antworten. |
| T02, T25 | Zwei synthetische Verbindungen mit derselben Modellbezeichnung und unterschiedlichen Berechtigungen anlegen. Ein Modell und sein Ziel entfernen, Migration wiederholen. | Getrennte IDs, verbleibendes Modell unverändert und kein ausgegebener Schlüssel. | Abhängiges Ziel zunächst mit 409 geschützt. Verbleibender Katalog und Pfad korrekt. Kein Geheimnis in Verbindungsansicht, Diagnose und Kontenexport. |
| T04, T05 | Zwei normale Konten, über- und untergeordnete Gruppe, eingeschränktes Modell und persönliche Inhalte. Rechteentzug, deaktiviertes Ziel, Sperre und Eigentumswechsel prüfen. | Vorschau stimmt mit der wirksamen Berechtigung überein. Private Inhalte und Zugangsdaten bleiben geschützt. | Katalog und Vorschau stimmten überein. Schreibsperre mit inzwischen entzogener Berechtigung griff. Private und eingeschränkte Verbindungen wurden keinem Nachfolger übergeben. |
| T05, T06 | In Chromium Konto verbinden, abmelden und erneut anmelden. Öffentlichen Ausschnitt in eigener Sitzung und zweitem Browserkontext aufrufen, anschließend widerrufen. | Alte Tabdaten entfernt, nur bestätigter bereinigter Ausschnitt sichtbar. | Wechsel über Anmeldeanbieter gelungen. Keine fremden Textstellen, E-Mail-Adressen oder alten Tabdaten. Entzug wirkte auch nach erneuter Aktivierung und nach Sicherung. |
| T09 | Kontingente für Konto und Gruppe mit vererbten Mitgliedschaften, aktiven Reservierungen und Versionen belegen. | Festes Zeitfenster und belegter Anteil einschließlich Reservierungen nachvollziehbar. | Anzeige und Serverwerte entsprachen dem Berechnungsstand. Eigentumswechsel innerhalb derselben Gruppe zählte den Speicher kein zweites Mal. |
| T17, T18 | Erinnerung aus einer Nachricht erst nach dem Backup annehmen und wieder vergessen. Temporäre Unterhaltung, Dokument und daraus abgeleiteten Index anlegen. | Bei Wiederherstellung bleibt die Nachricht im privaten Verlauf, aber aus künftigen Modellanfragen ausgeschlossen. Temporäre Daten und Index werden verworfen. | Kein betreffender Inhalt im neu aufgebauten Anfragekontext. Die alte Nachricht blieb für das richtige Konto sichtbar. Keine temporären Ressourcen oder übernommenen Suchindizes. |
| T19, T20 | Aufgabe zwischen Sicherung und Wiederherstellung ausführen. Die gleiche Fälligkeit nochmals prüfen. Einen Versandkanal getrennt testen. | Keine doppelte Benachrichtigung oder automatische Verwendung alter Zustellziele. | Ein logischer Lauf je Fälligkeit, nächster Termin nur beim richtigen Konto. Nach Offline-Wiederherstellung aktive Aufgaben pausiert, Gerätebindungen und Versandwarteschlange leer. |
| T21, T25 | Netzwerkregeln und Rückkehr vom Test-IdP prüfen. Fremde Herkunft, falsche Signatur, alten Zustand und gewechseltes DNS-Ziel simulieren. | Unzulässiger Login und ungeprüfte Ziele abgewiesen. | Ablehnung bestätigt. Das Prüfen des lokalen Dienststatus benötigte keinen externen Anbieteraufruf. |
| T26 | Chromium mit deutscher Oberfläche bei 1360 × 910 und öffentlicher Ansicht bei 375 × 720. Verwaltung per Suche öffnen, Diagnose herunterladen, Quoten und Sicherungen aufrufen. | Ansichten erreichbar und Ausschnitt ohne globalen horizontalen Überlauf. | Alle genannten Aktionen erreichbar, Ausschnitt passte in die Breite. Keine vollständige Abnahme aller Browser oder Bedienhilfen in dieser Probe. |

## T27 im Detail

Die [Serverprobe](../tests/test_ops_restore.py) prüft in separaten temporären Datenverzeichnissen, die [Docker-Probe](../tests/ops_smoke.py) zusätzlich mit echten Images, verschlüsselten Archiven, Volumes und einem neu gestarteten Webserver.

1. **Einen bekannten Stand anlegen.** Ein Administrator, zwei Mitglieder, eine Gruppe, ein eingeschränktes Modell, Nachrichten, zwei XLSX-Versionen, DOCX, Erinnerungen und ein wiederkehrender Termin bilden die Ausgangslage. Der Test archiviert auch noch nicht in die Hauptdatei übertragene SQLite-Änderungen.
2. **Den aktuellen Stand verändern.** Freigabe widerrufen, Datei und Gespräch löschen, Erinnerung vergessen und Aufgabe ausführen. Die Sicherung muss frühere bestätigte Versionen enthalten. Der aktuelle Rechte- und Löschstand begrenzt, was wieder zugänglich wird.
3. **Migration prüfen.** Ein früheres Schema 1 ohne nachträglich ergänzte Tabellen wurde gelesen und das aktuelle Schema zweimal angewandt. Auch nach dem Wechsel des einzigen aktiven Administrators gelang nur der aktuellen berechtigten Identität der Verwaltungszugriff. Eine simulierte neuere Schemaversion wurde abgewiesen und nicht umgeschrieben.
4. **Archive prüfen.** Die Offline-Probe `drill` verwendete Sicherung, Rechtestand und eigenständig verschlüsselten Tresorschlüssel. Ein falsches Passwort brach die Probe ab. Es blieb kein temporärer Arbeitsordner zurück. Die gültige Probe erzeugte nur einen Erfolgsnachweis und startete keine Aufgaben. Ein veralteter Rechtestand durfte die aktive Instanz nicht ersetzen.
5. **Isoliert wiederherstellen und anmelden.** Vorhandene Zielverzeichnisse blieben unangetastet. Sitzungen, Tickets, vorbereitete Aktionen und öffentliche Zugriffe blieben ungültig. Beide bestätigten Tabellenstände waren bytegleich, die nicht mehr freigegebenen und gelöschten Dateien lieferten 404. Benutzer, wirksame Gruppenrechte, eine beibehaltene Erinnerung und der private Verlauf blieben erhalten.
6. **Wiederanlauf prüfen.** Beim bereits ausgeführten Termin entstand keine zweite Benachrichtigung. Die nächste reguläre Ausführung erreichte nur das berechtigte Konto. Ein absichtlich abgebrochener Datenbanklauf änderte den Bereinigungsnachweis nicht. Beim nächsten erfolgreichen Durchlauf wurden drei direkt entfernte Datensätze und eine abhängige Löschung erfasst. Eine um mehr als drei Minuten verschobene Uhr markierte den letzten Nachweis als veraltet.

Ein Offline-Rechtestand kann Widerrufe und externe Zustellungen seit seinem Erstellungszeitpunkt nicht bezeugen. Bei unklarer Lage keine Freigaben erteilen und vor dem Wiederanlauf die unabhängigen Nachweise prüfen. Die Migration simuliert verschiedene Stände derselben Schemaversion. Ein Versionswechsel zwischen zwei veröffentlichten Produktgenerationen ist noch offen.

## Ergebnis des Docker-Laufs um 21:22 UTC

[Ausgelesene Messwerte ohne Nutzdaten](ops-release.json). Windows mit WSL2, Linux-Docker 29.8.0, Compose 5.5.1, 12 CPUs, 31,1 GiB RAM. Der Build mit vorhandenen Zwischenschichten dauerte 11,30 Sekunden. Nach weiteren 22,64 Sekunden waren die Dienste bereit. Die Werte sind Einzelmessungen des gesamten jeweiligen Containers einschließlich Cache und Prüfprogrammen. CPU-Sekunden sind seit Start kumuliert. Die Spalte für RAM-Spitzen endet beim ersten Stopp des jeweiligen Dienstes.

| Dienst | Image laut Docker | RAM nach Start | RAM-Spitze | CPU-Sekunden |
|---|---:|---:|---:|---:|
| App | 389,6 MiB | 95,5 MiB | 181,5 MiB | 12,976 |
| Office mit FFmpeg | 1.418,9 MiB | 18,4 MiB | 56,7 MiB | 3,789 |
| TLS-Proxy | separat | 8,8 MiB | 11,5 MiB | 0,733 |
| Code | 302,7 MiB | 17,7 MiB | 22,5 MiB | 1,505 |

- **Isolation.** App unter UID 10001, keine unerwarteten App-Dateien. Office hatte nur Loopback. Die lokalen Socket-Prüfungen dauerten 0,49 ms für Office und 0,45 ms für Code. Ein späterer Stopp des Office-Dienstes wurde erkannt. Der Code-Dienst verarbeitete nur das Prüfsignal.
- **TLS und Pfadpräfix.** Chromium erkannte den sicheren Kontext und die Mikrofon-API unter `/chatbob/`. Sichere Cookie-Attribute und Herkunftsprüfung bestanden. Der WebSocket für `/chatbob/api/voice/realtime` lieferte 101 nach Anmeldung, 403 ohne Cookie und 403 bei fremder Herkunft. Das absichtlich ungültige Einmalticket ergab danach Status 428 im JSON, ohne einen Modellserver anzusprechen. Ein gewöhnlicher Ping blieb auch mit Upgrade-Header HTTP 200.
- **Dateien, Sprache und Medien.** Übertragung von 32.044 Byte WAV über den lokalen STT-/TTS-Testdienst. Upload und identischer Rückdownload von 17.600.044 Byte in 1,14 s, eine übergroße Anfrage lieferte 413. XLSX zu PDF in 1,031 s mit LibreOffice 26.8.3.1, erwarteter OCR-Treffer mit Tesseract 5.5.0 in 0,531 s. Aus einem dreisekündigen stummen MP4 erzeugte FFmpeg 7.1.6 den erwarteten Mono-PCM-Ton mit 16 kHz und ein JPEG-Einzelbild.
- **SSE und Fehler.** Trotz gestopptem Office kam der vollständige Text von 131.072 Zeichen in 15 Ereignissen an. Erster Text nach 109 ms am Testclient, Abschluss nach 1,578 s. Der Server erfasste 6 ms Wartezeit und 32 ms bis zum ersten Text des Testanbieters. Ein zweiter, absichtlich stiller Auftrag lief nach 1,078 s ins konfigurierte Zeitlimit. Die Verwaltung meldete zwei abgeschlossene Aufträge, einen Fehler und 50 % Fehlerquote. Im App-Container blieben zu diesem Zeitpunkt 2.025.766.912 Byte bis zum RAM-Limit frei.
- **Sicherung und Neustart.** 18.108.470 Byte verschlüsselte Sicherung, Schlüsselkopie, Rechtekopie, Prüfungen und Offline-Probe in insgesamt 18,109 s. Wiederherstellung in neuem Slot in 3,171 s. Integrität, Fremdschlüssel und Tresor gültig. Die alte Sitzung erhielt 401. Nach erneuter Anmeldung war die ursprüngliche XLSX bytegleich abrufbar. Die zuletzt erfasste Bereinigung dauerte 1,46 ms. Sämtliche Test-Volumes wurden entfernt.

Dieser Lauf ist kein Lasttest und liefert keine p95-Aussage. Das Modell, eine GPU, echte Sprachqualität, ein produktiver Identitätsanbieter, Firefox, Safari, iOS und ein physischer Unraid-Server waren nicht Teil dieses Messaufbaus. Für die Anwenderprüfung der tatsächlich eingesetzten Installation den Anmeldeweg über den eigenen Proxy auf einem zweiten Gerät prüfen, mit einem synthetischen Testkonto sprechen und den Code, die Rechte und den Archivsatz vor Aufnahme echter Daten kontrollieren.

