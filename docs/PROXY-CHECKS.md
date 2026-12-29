# HTTPS, Plattform-API und isolierte Ausführung

Der Test am 2026-12-29 um 15:07:28 UTC nutzte die lokalen Kandidaten von Chatbob **0.7.0** unter Docker Desktop. Die Webanwendung und die beiden Worker liefen direkt aus den Images. Servercode, Oberfläche und Worker wurden nicht durch Dateien aus dem Arbeitsverzeichnis überlagert. Ein eigener Nginx-Container leitete den öffentlichen Testpfad an die private Instanz weiter. Chromium vertraute gezielt dem kurzlebigen Testzertifikat. Der Systemzertifikatsspeicher blieb unverändert.

## Geprüfter Stand

Die Webanwendung und die synthetische Gegenstelle liefen mit `0.7.0-rc2-79938`, Office und Code mit `0.7.0-rc-79938`. Der Test verglich vor dem Start die erwarteten Image-IDs mit Docker und nach dem Start die IDs der tatsächlichen Container. Die Boot-API meldete `0.7.0`. Die Angaben bezeichnen lokale Docker-Image-IDs und SHA-256-Prüfsummen. Die Prüfung lief ohne Registry und ohne Zugriff auf produktive Server. Gegenüber dem ersten Lauf änderte sich der Hash des Frontend-Builds. Der Server-Verzeichnishash blieb gleich.

| Artefakt | SHA-256 |
| --- | --- |
| `chatbob-ops-web` | `1b003cd055c2fd8b5d7bdb73e08f7b1a64f8d3448ef5603460b640759d7c68f3` |
| `chatbob-ops-office` | `566036a937d502f59fe66d4a72b6505e30df8ca6ac7ec5d38b996affc96110be` |
| `chatbob-ops-code` | `7d40347c25e11fc3fdb4357e770a77667ec823fc391245094b95c892f216f1a4` |
| Nginx | `83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce` |
| Serververzeichnis im Web-Image | `94cb7c19e72618d6900fbaa3c76f67c83f38b17db502fd4af212d60fd2bee9b2` |
| Frontend-Build im Web-Image | `794ad253b46383e200499c38b8b1ac3b1b06b971f0998280780f8e6be473d44f` |
| Office-Worker im Image | `0eeec51cb8b20a2b7bc48fb87ddef38148d809843cabeb8288b5c6ba49073804` |
| Code-Worker im Image | `c45e8386a0d29cd56c09f8c677090377b52a5df81bbaa13491e17f44606f112e` |
| Nginx-Konfiguration | `0caedc43416e8b45e66c755cd1bc634d1a3d8785f37b245a6f385f10c8c0eff0` |

Web und Office sind reguläre Builds. Das zusätzliche Code-Testimage entstand ohne Netzwerkzugriff mit der vorhandenen Laufzeit von `chatbob-code:dev` (ID `6fe4d92234448c989ad0b1c1f204c16f90f4ef377cd5295334f4ff48153d531b`). Es enthält die aktuelle `deploy/code_worker.py` als `/worker.py` im Image. Die vorhandenen WASI-Module wurden weiterverwendet. Der Abruf und die Neukompilierung der Laufzeitabhängigkeiten waren daher nicht Teil dieses Tests.

Verzeichnishashes berücksichtigen je Datei in sortierter Pfadreihenfolge den relativen UTF-8-Pfad mit `/`, ein Nullbyte und den binären SHA-256-Wert des Inhalts. Die Laufzeitumgebung umfasste Docker 29.8.0 / 6.18.58.1-microsoft-standard-WSL2, Compose 5.5.1, Python 3.12.16, wasmtime 52.0.1 (f2806c6e8 2026-12-22), Nginx 1.30.9, LibreOffice 26.8.3.1, Tesseract 5.5.0, FFmpeg 7.1.6-0+deb13u1 und Chromium 161.0.8219.4.

## Ergebnisse

| Prüfung | Beobachtung |
| --- | --- |
| Öffentliche Adresse | `https://127.0.0.1:18435/labor/chatbob` führte zu `/labor/chatbob/`. Falsche weitergeleitete Header änderten das Ziel nicht. Skripte und API verwendeten das Präfix. `/api/ping` außerhalb des Präfixes lieferte 404. |
| Sitzung | Sicherer Browserkontext und Medien-API verfügbar. Der Sitzungscookie trägt `Secure`, `HttpOnly`, `SameSite=Strict` und den konkreten Pfad. Eine fremde Origin und `Sec-Fetch-Site: cross-site` wurden mit 403 zurückgewiesen. |
| Modellwähler | Chromium öffnete bei 1400 × 900 und 360 × 800 jeweils den Dialog mit dem Testmodell `Offline`. Der Dialog blieb innerhalb der Fensterbreite, hatte keinen horizontalen Überlauf und ließ sich per Escape schließen. `aria-expanded` wechselte jeweils von `true` zu `false`. |
| [Plattform-API](API.md) | Chromium erstellte einen lokalen Textschlüssel, prüfte die Modellfreigabe ohne Sitzungscookie, schloss die einmalige Anzeige, prüfte den Eintrag und widerrief ihn. Der nächste Zugriff ergab 401. |
| Lange Antwort bei gestopptem Office-Worker | 393.216 Zeichen über HTTPS in 14,516 Sekunden, erster Text nach 0,078 Sekunden. 98 SSE-Ereignisse mit 95 Fortsetzungen. Nach absichtlichem Schließen und Wiederverbinden über die Sequenznummer stimmten rekonstruierter Text und Endstand mit dem vollständigen Sollwert überein. |
| Zeitüberschreitung | Die synthetische Gegenstelle blieb 2,5 Sekunden still. Beim Leerlauflimit von einer Sekunde meldete der Chat nach 1,063 Sekunden den Zeitfehler. |
| Dateien | 17.600.044 Byte synthetischer PCM-WAV-Daten in 0,375 Sekunden hochgeladen und bytegenau heruntergeladen. Die Anwendung lehnte 33.600.044 Byte mit 413 ab. |
| Spracherkennung und Ausgabe | 32.044 Byte synthetische WAV-Daten übertragen, Testtranskript empfangen und identische Audiodaten zurückerhalten. |
| Direktes Audio über WSS | Chromium übermittelte 4.800 Byte PCM durch den TLS-Proxy. Die interne Gegenstelle prüfte die Stille, gab zwei finale Transkripte und 96.000 Byte PCM zurück. Der Client bestätigte den Empfang und die Anwendung schloss die Gesprächsrunde ab. |
| WSS-Zugriffsgrenzen | Upgrade mit Anmeldung und korrekter Herkunft ergab 101. Fehlende Anmeldung und falsche Herkunft ergaben 403. Ungültiges Einmalticket ergab 428. Andere HTTP-Routen wechselten nicht das Protokoll. |
| Office und OCR | Die Arbeitsmappe ergab eine PDF-Datei mit 29.538 Byte in 0,375 Sekunden. Die Texterkennung fand `2400` im synthetischen Beleg nach 0,203 Sekunden. |
| Office-Ausfall und Wiederanlauf | Der absichtlich gestoppte Testworker meldete `offline`. Sein PDF-Export lieferte 503. Nach dem Neustart war der Status `ok`. Die ursprüngliche Arbeitsmappe blieb bytegleich, ihr PDF-Export enthielt auf 2 Seiten die erwarteten Texte `Speicher` und `Netzwerk`. |
| Medienverarbeitung | Der Office-Worker verarbeitete über den Unix-Socket drei Sekunden synthetisches Video. Ausgabe waren 96.334 Byte WAV in Mono bei 16 kHz und 242 Byte JPEG. |
| [Code-Arbeitsbereich](CODE.md) | Die Summe aus 10, 12 und 20 in einer Textdatei ergab in Python 42 (92 ms) und in JavaScript 42 (17 ms). Eine abweichende Dateiauswahl scheiterte mit 428, die erneute Verwendung derselben Freigabe mit 409. |

Der Test nutzt feste synthetische Texte und Stille. Mikrofonhardware, hörbare Wiedergabe, Erkennungsqualität echter Sprachmodelle und reale Anbieter waren nicht beteiligt. Der Zeitfehler betrifft den Leerlauf des Backend-Dienstes. Der sehr viel längere Nginx-Grenzwert wurde nicht künstlich abgewartet.

## Ressourcen

Ein einzelner lokaler Durchlauf. CPU-Zeit ist die kumulierte Nutzung aller Prozesse des jeweiligen Containers. Speicherhöchststände stammen aus `memory.peak`. Bei Office wurden die Messungen vor dem absichtlichen Stopp und nach dem Wiederanlauf getrennt erfasst. Image-Größen sind logische Docker-Größen und können gemeinsame Ebenen enthalten.

| Dienst | CPU-Sekunden | RAM-Spitze in MiB | Image in MiB |
| --- | ---: | ---: | ---: |
| Webanwendung | 7,925 | 189,1 | 391,7 |
| Nginx | 0,462 | 21,6 | 96,5 |
| Synthetische Gegenstelle | 1,511 | 37,5 | Web-Image mitgenutzt |
| Office vor Stopp | 1,750 | 102,7 | 1.418,9 |
| Office nach Neustart | 0,615 | 59,8 | wie zuvor |
| WASI-Worker | 0,949 | 101,9 | 302,7 |

Das isolierte Netzwerk von Anwendung und Gegenstelle hatte keine Internetroute. In beiden Workern war nur `lo` vorhanden. Datenbank, Testkonten, Zertifikat, Testcontainer, projektbezogene Netzwerke und Volumes wurden anschließend entfernt. Die lokalen Image-Tags blieben erhalten.

## Wiederholen

Der [Test](../tests/proxy_checks.py) setzt die drei oben genannten lokalen Images und das in [deploy/proxy.yaml](../deploy/proxy.yaml) festgelegte Nginx-Image voraus. Benötigt werden lokales Docker mit Compose, die installierten Projektabhängigkeiten und Playwright-Chromium. Die Loopback-Ports 18435 und 18436 müssen frei sein. Nicht gleichzeitig die UI-Prüfung des Code-Arbeitsbereichs auf 18435 starten.

Der normale Aufruf erwartet denselben Tag für alle drei Images. Für den gemischten Stand RC2/RC1 passt dieser PowerShell-Block ausschließlich die temporäre Compose-Datei der Prüfung an. Die lokale Web-Gegenstelle verwendet dasselbe Web-Image wie die Anwendung. Die Prüfungen der Image-IDs bleiben aktiv. Es wird kein Image umbenannt.

```powershell
@'
import json
from tests import proxy_checks as checks

class RC2(checks.CandidateProof):
    def stage(self):
        super().stage()
        overlay = self.directory / "candidate.json"
        config = json.loads(overlay.read_text(encoding="utf-8"))
        tag = "0.7.0-rc2-79938"
        web = "chatbob-ops-web:" + tag
        for service in ("app", "probe"):
            config["services"][service]["image"] = web
        overlay.write_text(json.dumps(config), encoding="utf-8")
        self.env["CHATBOB_IMAGE"] = web
        self.report["build"]["webTag"] = tag

checks.CandidateProof = RC2
checks.main()
'@ | uv run --frozen --offline python - `
    --image-tag 0.7.0-rc-79938 `
    --web-id sha256:1b003cd055c2fd8b5d7bdb73e08f7b1a64f8d3448ef5603460b640759d7c68f3 `
    --office-id sha256:566036a937d502f59fe66d4a72b6505e30df8ca6ac7ec5d38b996affc96110be `
    --code-id sha256:7d40347c25e11fc3fdb4357e770a77667ec823fc391245094b95c892f216f1a4
```

Die zusätzliche Prüfung des Modellwählers lief einmalig im isolierten Chromium-Profil. Der Block oben wiederholt die regulären Prüfschritte. Für den zusätzlichen UI-Schritt nach dem Testlogin auf 1400 × 900 und 360 × 800 wechseln, jeweils den Modellwähler öffnen, den Eintrag `Offline` und die Dialogbreite prüfen und mit Escape schließen. `aria-expanded` muss beim Öffnen auf `true` und beim Schließen wieder auf `false` wechseln.

Die 26 gezielten Python-Tests aus dem ersten 0.7.0-Lauf deckten Laufzeitrechte, lokale Modellbindung, Gruppenzugriff, Budgets, Freigaben, Sitzungsgrenzen, Abbruch, Datenexport und den [Import](IMPORT.md) ab. Sie lassen sich separat wiederholen.

```powershell
uv run --frozen --offline python -m pytest -q tests/test_platform_api.py tests/test_auth.py tests/test_exports.py tests/test_message_stream.py tests/test_imports.py
```

Der Compose-Lauf prüft den lokalen Docker-Kontext, wählt einen zufälligen eigenen Projektnamen, verwendet eine leere Umgebungsdatei und startet mit `--no-build --pull never`. Ohne Image-Optionen führt das Skript die separate Quellprüfung mit temporär eingebundenem Servercode und neu gebauter Oberfläche aus.

## Wenn der eigene Proxy abweicht

- Bei **leerer Seite oder 404 für Skripte** prüfe, ob `CHATBOB_PREFIX` genau dem öffentlichen Pfad ohne abschließenden Schrägstrich entspricht und der Proxy den ganzen Pfad weiterreicht. Das Weiterleitungsziel muss den abschließenden Schrägstrich ergänzen.
- Bei **Anmeldefehlern oder 403** prüfe, ob `CHATBOB_ORIGIN` Schema, Host und ggf. Port ohne Pfad enthält. `CHATBOB_HTTPS=1` setzen, die Zertifikatskette prüfen und den vollständigen Host weiterreichen. Den Cookie-Pfad kontrollieren.
- Wenn die **Antwort erst am Ende erscheint**, schalte Pufferung und Cache auf jeder beteiligten Proxy-Stufe ab. Auf `text/event-stream`, die ersten Ereignisse und den Lese-Timeout achten. Den Leerlauf des Modelldienstes gesondert prüfen.
- Bei **Verbindungsfehlern im Sprachmodus** prüfe das WebSocket-Upgrade auf `/labor/chatbob/api/voice/realtime` über HTTP/1.1 mit derselben öffentlichen Herkunft. Bei 428 die Sitzung prüfen und ein frisches Ticket anfordern.
- Wenn **große Uploads scheitern**, prüfe die zulässige Anfragengröße, die Sendezeit und die Pufferung bei Proxy und vorgeschalteten Diensten. Ein höheres Proxy-Limit hebt die Dateigrenze der Anwendung nicht auf.

Konfiguration und weitere Fehlerbilder stehen im [Betriebsleitfaden](OPERATIONS.md).
