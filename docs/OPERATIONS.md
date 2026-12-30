# Chatbob betreiben

Diese Anleitung gilt für **eine Instanz mit einem Uvicorn-Prozess** und einem lokalen SQLite-Datenbestand. Aufträge, Warteschlangen pro Anbieterhost und das Aufräumen laufen im selben Prozess. Ein zweiter schreibender Server würde diese Koordination umgehen. Die Modellrechnung findet auf einem separat eingerichteten Server statt. Eine GPU und ein Anbieterabonnement sind für die Web-App optional.

## Start auf Windows und Linux

Docker Desktop im Modus Linux-Container oder Docker Engine mit Compose-Plugin und BuildKit installieren. Die [Docker-Installationsanleitung](https://docs.docker.com/compose/install/) beschreibt beide Wege. Getestet wurden Windows, WSL2, Engine 29.8.0 und Compose 5.5.1. Die Dateien verwenden die Compose-Spezifikation und `docker compose` mit `up --wait`. Bei älteren Installationen die Verfügbarkeit mit `docker compose up --help` prüfen. Ports bleiben in der Grundeinstellung auf Loopback. Im Projektverzeichnis ausführen.

```powershell
.\Start-Chatbob.ps1
docker compose exec app python -m server.maintenance setup-code
```

`http://127.0.0.1:8177/` auf diesem PC öffnen. Den einmaligen Einrichtungscode nur im lokalen Terminal ablesen und in die Ersteinrichtung eingeben. Erstes Administratorkonto mit eigenem Passwort erstellen. Für eine private Instanz geschlossene Registrierung oder Einladungen wählen. Anschließend den zweiten Faktor einrichten und Wiederherstellungscodes außer Haus sicher verwahren. Das Setup entfernt `setup.txt`. Bei bereits eingerichteten Daten verweigert das Kommando die Ausgabe.

`.\Stop-Chatbob.ps1` stoppt die Dienste. `.\Start-Chatbob.ps1 -NoBuild` verwendet vorhandene Images. `-ChatOnly` startet gezielt die App und lässt bereits gestartete Dienste unverändert. `-WithCode` startet den optionalen [Code-Dienst](CODE.md). `-WithVoice` ergänzt den lokalen Sprachdienst. `-WithTls` aktiviert den weiter unten beschriebenen Proxy und gehört dann auch an `.\Stop-Chatbob.ps1`. Die Skripte prüfen vor dem Start den lokalen Docker-Kontext. Ist das Ausführen von Skripten gesperrt, funktionieren dieselben Compose-Befehle direkt.

```sh
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
docker compose exec app python -m server.maintenance setup-code
docker compose stop
```

Für reinen Chat beim ersten Start `docker compose up -d --build --wait app` verwenden. Eine Verbindung und eine exakte Modell-ID im Verwaltungsbereich anlegen. Der Server erreicht den Anbieter. Im Container bezeichnet `127.0.0.1` den Container selbst. Für ein zugelassenes internes Ziel eine im Container auflösbare Adresse verwenden und die aufgelösten IPs prüfen. Bei geänderten internen IPs ist eine erneute Freigabe nötig. Browser und Modellserver benötigen keine direkte Verbindung.

In einer frischen Installation ist kein Modellschlüssel enthalten. Optional kann der Betreiber vor dem ersten Konto mit `docker compose exec app python -m server.bootstrap --airouter` ein Startprofil im geschützten Terminal hinterlegen. `--status` zeigt den Zustand ohne Schlüssel. Erst nach Einrichtung liegen die Zugangsdaten verschlüsselt im Tresor. Vorab-Tickets werden nie archiviert. Bei bereits eingerichteten Konten die Verbindung in der Verwaltung pflegen. Die Vorbelegung selbst sendet keine Anfrage.

### Entwicklung ohne Container

Node.js 24 mit npm und uv 0.13.5 verwenden. Unterstützt sind Python 3.12 und 3.13. Der Build im Container verwendet 3.12. Direkt im Projektordner starten.

```sh
uv sync --frozen
npm ci
npm run build
uv run --frozen uvicorn server.main:app --host 127.0.0.1 --port 8177 --workers 1 --no-access-log --no-proxy-headers --no-server-header
```

In einem zweiten Terminal `uv run --frozen python -m server.maintenance setup-code` ausführen. Beenden mit Strg+C. Das native Standardverzeichnis `.data` ist unabhängig vom Docker-Volume. Unter Windows dessen NTFS-Berechtigungen auf Betreiber und Dienstkonto begrenzen. Vorhandene Installationen nur mit ihrem ursprünglichen Datenpfad und Tresorschlüssel öffnen. `.env` dient der Compose-Konfiguration. Für den nativen Prozess die benötigten `CHATBOB_*`-Werte als Prozessumgebung setzen. Für isolierte Konvertierung und OCR die Compose-Installation verwenden.

## Speicherorte und Betriebsgrenzen

| Ort oder Einstellung | Inhalt und Verantwortung |
|---|---|
| `data:/data`, `CHATBOB_SLOT=main` | Im Unterverzeichnis `main` liegen `chatbob.sqlite` samt WAL/SHM, `vault.key` und vor Abschluss der Einrichtung `setup.txt`. Andere Slots dienen dem geprüften Rückweg. Der Hostbetreiber schützt alle Slots wie Produktivdaten. |
| `backups:/backups` | Eigenes benanntes Volume nur im kurzlebigen Dienst `ops`. Die Web-App hat keinen Zugriff. Sicherungen separat auf ein anderes Medium kopieren. |
| `bridge:/bridge` | Nur der Unix-Socket des Office-Dienstes. Die App mountet das Volume schreibgeschützt. Office hat keinen Zugang zu Datenbank, Archiv oder Netzwerk. |
| `code-bridge:/code-bridge` | Nur der Unix-Socket des optionalen Code-Dienstes. Der Web-App genügt Lesezugriff auf das Volume. |
| `/tmp` | Größenbegrenzter temporärer Speicher im Container, mit `noexec,nosuid,nodev`. Konvertierungsprofile leben jeweils nur für einen Auftrag. |
| `CHATBOB_STORAGE` und `CHATBOB_ARCHIVES` | Optional absolute lokale Verzeichnisse anstelle von Volumes. Vorher mit Schreibrecht für UID/GID 10001 und restriktiven Berechtigungen anlegen. Daten und Sicherungen auf getrennten Medien halten. |
| `CHATBOB_PORT` | Veröffentlichter Port der App auf `127.0.0.1`. Intern bleibt Port 8177. Pro Instanz einen festen Compose-Projektnamen und eigene Verzeichnisse verwenden. |

Die Vorlage [.env.example](../.env.example) enthält ausschließlich Konfiguration. Änderungen in eine lokale `.env` kopieren. Ein Wechsel des Projektnamens, Slots oder Volume-Pfads kann wie eine leere Installation aussehen. Bei unerwarteter Ersteinrichtung den Dienst stoppen und zuerst `docker compose config`, `docker compose volumes` und die ursprünglichen Einstellungen prüfen. Niemals parallel auf dieselbe Datei schreiben. SQLite im WAL-Modus braucht lokale Dateisperren und gemeinsamen Speicher. Netzfreigaben und Cloud-Synchronisation für den aktiven Bestand vermeiden. Details enthält die [SQLite-Dokumentation zu WAL](https://sqlite.org/wal.html).

Der Tresor schützt Anbieterzugänge und MFA-Geheimnisse mit Fernet. Die Datenbank enthält außerdem Klartext wie Nachrichten und Dokumente. Betriebssystemzugriffe, Volume-Snapshots und Datenträgerverschlüsselung bleiben Aufgabe des Betreibers. Wer Daten und Tresorschlüssel gemeinsam kopieren kann, kann die Geheimnisse lesen. Die lokale Web-API veröffentlicht weder den Schlüssel noch die Sicherungsdateien.

## HTTPS und Unterverzeichnis

Beispiel für einen bestehenden Proxy mit der öffentlichen URL `https://chat.example.test/chatbob/`. In `.env` eintragen.

```dotenv
CHATBOB_PREFIX=/chatbob
CHATBOB_ORIGIN=https://chat.example.test
CHATBOB_HTTPS=1
```

Die öffentliche Adresse enthält Schema, Host und bei Bedarf den abweichenden Port. Das Präfix gehört ausschließlich in `CHATBOB_PREFIX`. Der Proxy leitet die vollständige URI samt Präfix weiter. Bei Betrieb auf der Domainwurzel das Präfix leer lassen. Weitergereichten Client-Headern vertraut die App standardmäßig nicht. Für einen eigenen Nginx-Proxy auf dem Docker-Host diese Zuordnungen einmal im `http`-Block eintragen. Das [WebSocket-Upgrade](https://nginx.org/en/docs/http/websocket.html) gilt nur für die Sprachroute.

```nginx
map "$uri:$http_upgrade" $chatbob_upgrade {
    default "";
    ~*^/(?:[a-z0-9_-]+/)*api/voice/realtime:websocket$ websocket;
}
map $chatbob_upgrade $chatbob_connection {
    default "";
    websocket upgrade;
}
```

Der folgende Ausschnitt gehört in den bereits für diesen Host und sein gültiges Zertifikat eingerichteten HTTPS-Server.

```nginx
location = /chatbob { return 308 /chatbob/; }
location /chatbob/ {
    client_max_body_size 50m;
    proxy_pass http://127.0.0.1:8177;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Upgrade $chatbob_upgrade;
    proxy_set_header Connection $chatbob_connection;
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_cache off;
    proxy_read_timeout 1900s;
    proxy_send_timeout 120s;
    access_log off;
}
```

Der fehlende Pfad am Ende von `proxy_pass` erhält die URI. Deaktivierte Pufferung ermöglicht frühe Ereignisse im laufenden Chat. Die [Nginx-Proxy-Dokumentation](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) beschreibt beide Einstellungen. Ein Proxy in einem anderen Container verwendet ein gemeinsam freigegebenes Netz und das Ziel `app:8177`. Im Proxy-Container zeigt Loopback auf den Proxy selbst.

**Vertrauliche Übertragungen.** Bei der [PDF-Kurzansicht](INTAKE.md#passwortgeschützte-pdfs) durchlaufen Datei und Passwort den eigenen HTTPS-Proxy. Für `/api/files/protected-preview` und die Variante mit Präfix wie `/chatbob/api/files/protected-preview` weder Anfrage- noch Antwortkörper speichern. Protokollierung von Formularinhalten, HTTP-Tracing, Cache und temporäre Dateipuffer an jedem vorgeschalteten Dienst prüfen. Der [mitgelieferte Proxy](../deploy/nginx.conf) deaktiviert die Pufferung in beide Richtungen. Die Anwendung speichert die Kurzansicht nicht in der Bibliothek.

### Mitgelieferter TLS-Proxy

[deploy/proxy.yaml](../deploy/proxy.yaml) startet zusätzlich Nginx aus [deploy/nginx.conf](../deploy/nginx.conf). Ein eigenes Verzeichnis nur mit `fullchain.pem` und `privkey.pem` außerhalb des Projekts bereitstellen. UID 10001 braucht Lesezugriff auf beide Dateien. Das Zertifikat muss zum Hostnamen passen und auf den Endgeräten vertrauenswürdig sein. Es gibt keine automatische Ausstellung. Das folgende Beispiel bleibt lokal erreichbar.

```dotenv
CHATBOB_PREFIX=/chatbob
CHATBOB_ORIGIN=https://chat.example.test:8443
CHATBOB_HTTPS=1
CHATBOB_TLS_CERT_DIR=/srv/chatbob/tls
CHATBOB_TLS_BIND=127.0.0.1
CHATBOB_TLS_PORT=8443
```

```sh
docker compose -f compose.yaml -f deploy/proxy.yaml up -d --build --wait
docker compose -f compose.yaml -f deploy/proxy.yaml exec tls nginx -t
docker compose -f compose.yaml -f deploy/proxy.yaml exec tls nginx -s reload
```

Nach dem Zertifikatswechsel prüfen und neu laden. Für ein privates Netz bewusst eine lokale Server-IP für `CHATBOB_TLS_BIND` wählen, Firewall und erlaubte Clientnetze prüfen und DNS auf diese Adresse richten. Die Web-App selbst bleibt auf Host-Loopback gebunden. Bei optionalen Diensten dieselbe Liste der Compose-Dateien auch für Updates und Stopps verwenden.

### Fehlersuche

| Symptom | Prüfung |
|---|---|
| Leere Seite oder fehlende Assets | Präfix nur einmal in der weitergeleiteten URI, abschließender Schrägstrich beim Seitenaufruf. `GET /chatbob/api/ping` liefert `{"ok":true}`. |
| 403 bei Anmeldung oder Schreiben | `Origin` im Browser und `CHATBOB_ORIGIN` einschließlich Port vergleichen. Host erhalten. Cookies und CSRF-Prüfung aktiviert lassen. |
| Sofort wieder abgemeldet | HTTPS, Secure-Cookie, Cookie-Pfad, Hostname und Client-Uhr prüfen. Bei `CHATBOB_HTTPS=1` die HTTPS-URL verwenden. |
| Antwort kommt erst am Ende | SSE-Route `/api/messages/…/events` prüfen, Proxy- und CDN-Puffer sowie Cache abschalten. Übertragungsgrenzen für lange Antworten prüfen. |
| Echtzeitsprache verbindet sich nicht | Bei `wss://chat.example.test/chatbob/api/voice/realtime` Präfix und Pfad prüfen. HTTP/1.1 zum App-Server, beide Upgrade-Header und das ursprüngliche `Origin` erhalten. Bei 403 die Anmeldung und den erwarteten HTTPS-Origin prüfen. |
| Mikrofon fehlt | Vertrauenswürdige HTTPS-Verbindung, Browserfreigabe, Aufnahmegerät, installierten Sprachdienst prüfen. Im LAN reicht unverschlüsseltes HTTP für Browsermikrofone regelmäßig nicht. |
| 413 | Proxy und Anwendung begrenzen den Request auf 50 MiB, Einzelupload auf 32 MiB. Mikrofon-WAV bis 6 MiB und 125 Sekunden. |
| 502, 503 oder Timeout | `docker compose ps` und `docker compose logs --tail 40 app office` prüfen. Dienstadresse, DNS, geänderte IP, Zertifikatskette, Verbindungslimit und Leerlaufzeit kontrollieren. Office-Konvertierung hat 45 Sekunden Prozesszeit. |
| Ungewöhnliche Diagnose | Uhrzeit, Supportcode und Status weitergeben. Vor der Weitergabe Logs prüfen. Keine Cookies, Tokens, Primärdateien, Rohaufnahmen oder vollständigen URLs mit Anmeldedaten übernehmen. |


### Auf dem Smartphone öffnen

Für Zugriff außerhalb des lokalen Rechners HTTPS mit gültigem Zertifikat verwenden. Die Startseite einschließlich des vorgesehenen Präfixes und des abschließenden Schrägstrichs aufrufen. Wenn der Browser die Installation oder eine Verknüpfung auf dem Startbildschirm anbietet, die angezeigte Adresse und das Symbol prüfen. Das [Manifest](../public/chatbob.webmanifest) verwendet einen relativen Startpfad mit demselben Geltungsbereich und fordert den eigenständigen Fenstermodus an. Unter `/labor/arbeitsraum/` müssen daher auch `chatbob.webmanifest`, `bob.svg` und `bob.png` in genau diesem Verzeichnis erreichbar sein. Umleitungen auf das Stammverzeichnis oder eine HTML-Anmeldeseite anstelle des Manifests beeinträchtigen die Einrichtung.

Die Anwendung benötigt eine erreichbare Instanz. Sie richtet keinen Offline-Cache für Unterhaltungen oder API-Antworten ein. Der vorhandene Worker für Aufgabenzustellung gehört zum separaten Benachrichtigungspfad. Lokale Entwürfe und bereits gespeicherte Dateien sind in der [Datenmatrix](DATA.md) beschrieben. Die [Mobilprüfung](OPERATIONS-TESTS.md#verwaltung-mobile-ansicht-und-anbieterfehler) dokumentiert den geprüften Umfang.

## Betriebszustand und Kontingente

Über die Lupe **Einstellungen suchen** im Kopf der Verwaltung nach einer Funktion oder einer Auswirkung suchen. Beispielsweise führt „Latenz“ zur Betriebsansicht, „Aufbewahrung“ zu den Richtlinien. **Standardwerte einsetzen** bereitet die Vorgaben vor. Erst **Speichern** übernimmt sie. Beim Verkürzen von Löschfristen oder Abschalten [öffentlicher Textlinks](ACCOUNTS.md) erscheint eine zusätzliche Warnung.

Unter **Verwaltung → Zustand** lassen sich die letzte Stunde, 24 Stunden, sieben oder 30 Tage auswählen. Die Zahlen aktualisieren sich alle 15 Sekunden, solange die Seite aktiv ist. Eine fehlende Messung erscheint als Strich. Der Zustand löst keine Anfragen an Modellanbieter aus.

- **Kapazität** zeigt den freien und gesamten Platz des Datenlaufwerks sowie SQLite einschließlich WAL und Begleitdateien. Prozess-RAM, bisherige RAM-Spitze und CPU-Sekunden beziehen sich auf die Anwendung. Die Prozess-CPU zeigt die verbrauchte CPU-Zeit geteilt durch die verstrichene Zeit zwischen Abrufen. 100 % entsprechen einem durchgehend ausgelasteten logischen Kern. Bei kürzeren Abständen als einer halben Sekunde bleibt der letzte gültige Messwert stehen. Unter Linux mit cgroup v2 erscheinen die verfügbaren Werte für CPU-Limit, RAM-Limit, Spitze und freien Container-RAM. Der freie Wert ist Limit abzüglich aktuellem Verbrauch einschließlich Cache. Für externe Modellserver oder GPUs fehlen diese lokalen Messwerte. Ein [separater Messlauf mit eigener Testdatenbank](OPERATIONS-TESTS.md#ressourcen-des-webprozesses) dokumentiert den Aufwand der App.
- **Lokale Dienste prüfen** sendet einmalig `PING` über die Unix-Sockets von Office und Code. Der Dienst muss mit `PONG` antworten. Die Zeit umfasst Transport und mögliche Wartezeit. Ein Zeitlimit von 650 ms kann auf einen bereits beschäftigten Worker hinweisen. Bei alten Images ohne Prüfprotokoll beide Worker aktualisieren. Anschließend bei Bedarf einen kleinen Test mit einem neutralen Dokument durchführen. Vorhandensein des Sockets, erfolgreiche Antwort und die Freigabe zur Programmausführung werden getrennt angezeigt.
- **Modellendpunkte** unterscheidet die gespeicherte Freigabe, die letzte manuelle Probe unter **Verbindungen** und die Zeit vom Anbieteraufruf bis zum ersten empfangenen Text. Der Vorlauf umfasst auch eine etwaige Recherche. Mittelwert und Maximum zählen nur tatsächlich aufgezeichnete Zeiten. Die Verwaltung zeigt keine privaten Anbieter anderer Konten. Optionalen Diensten können sichtbare Zuweisungen fehlen. Eine Zuweisung belegt keinen aktuellen Verbindungserfolg.
- **Aufträge** zeigt auch aktive Chat- und Medienaufträge von vor dem gewählten Zeitraum. Der zeitliche Filter bezieht sich bei beendeten Aufträgen auf deren letzten Bearbeitungszeitpunkt. Die Fehlerquote teilt fehlgeschlagene durch alle beendeten Aufträge. Unterbrechungen bleiben getrennt. Höchstens 100 Detailzeilen und zusätzlich die Gesamtzahlen für den Zeitraum sind sichtbar.
- **Warteschlange für ausgehende Anfragen** misst die Zeit zwischen dem Anstellen am Zielhost und dem Erhalt des lokalen Zugriffs. Erst danach folgen Namensauflösung und Verbindungsaufbau. Wartefristüberschreitungen und Abbrüche zählen getrennt. Die Messwerte kosten keinen zusätzlichen Anbieteraufruf. Pro Prozess bleiben höchstens 4.096 Vorgänge ohne Host-, Anfrage- oder Benutzerkennung im Arbeitsspeicher. Ein Neustart beginnt diese Stichprobe neu. Median und P95 beziehen sich auf die im gewählten Zeitraum zugelassenen Anfragen. Bei den separaten Antwortzeiten im Chat beruhen die beiden Perzentile auf höchstens 4.096 aktuellen Werten pro Zeitabschnitt. Der Vorlauf im Chat kann außerdem Vorbereitung und Recherche enthalten.
- **Auftragsplätze je Verbindung** zählt die laufenden und wartenden Reservierungen einschließlich älterer Aufträge. Vom gesetzten lokalen Limit bleiben entsprechend viele Plätze frei. Bei gesperrten Verbindungen stehen null Plätze zur Verfügung. Ohne Limit bleibt die freie Kapazität unbekannt. Die Freigabe am Zielhost und strengere Kontingente bleiben wirksam.
- **Verbrauch** gruppiert sämtliche abgeschlossenen Buchungen im Zeitraum nach Modell, Verbindung, Konto, damaliger Gruppenzugehörigkeit oder UTC-Tag. Jede Währung bleibt getrennt. Bei Mitgliedschaft in mehreren Gruppen erscheint eine Buchung in jeder damaligen Gruppe. Diese Zeilen dürfen nicht addiert werden. Entfernte oder private Zuordnungen bleiben zusammengefasst. Fehlende Preise und unklare Währungen werden separat gezählt. Unter der Summe für Token und Kosten stehen der gemessene und geschätzte Anteil. Der Detailverlauf zeigt bis zu 300 einzelne Buchungen einschließlich offener Reservierungen.
- **Kontingente** stehen unter Verbrauch und im jeweiligen Konto- oder Gruppendialog bereit. Sie verwenden die gespeicherten Grenzen und deren eigene feste UTC-Zeitfenster. Die Uhrzeit im Browser ist lokal. Gesamtverbrauch und reservierter Anteil bestimmen den verbleibenden Spielraum. Aktive Reservierungen gelten über Fenstergrenzen hinweg. Gruppen teilen sich das Limit, einschließlich indirekter Mitgliedschaften. Bei Verbrauchsbuchungen gilt die Gruppe zum Auftragszeitpunkt, beim Speicher die aktuelle Zuordnung. Alle Versionen und noch vorhandene Papierkorbdaten zählen mit. Ein Eigentumswechsel innerhalb derselben Gruppe belegt den Gruppenspeicher kein zweites Mal.
- **Warnungen im Chat** beziehen sich auf den geplanten Höchstverbrauch. Die tatsächliche Buchung kann darunter liegen. Bei einer Ablehnung zeigt die App je nach Ursache das nächste Zeitfenster, den belegten Betrag und die angefragte Menge oder die erforderliche Währung. Aus dem Entwurf heraus lassen sich Antwortlänge und Modellauswahl prüfen. Die App startet dabei keinen weiteren Auftrag.
- **Geldbeträge** werden getrennt nach Währung ausgewertet. Für jedes harte Kostenlimit gelten im selben Zeitraum die Währung der bestehenden kostenpflichtigen Buchungen und der aktiven Reservierungen. Das betrifft beispielsweise einen Vergleich mit EUR und USD bei einem gemeinsamen Gruppenbudget. Getrennte Modellbudgets erlauben verschiedene Währungen, sofern kein gemeinsames Geldlimit greift. Bei mehreren vorhandenen Währungen oder fehlender Währungsangabe für eine positive Buchung bleibt ein gemeinsames hartes Kostenlimit für neue kostenpflichtige Aufträge gesperrt. Der Dienst legt keinen Wechselkurs fest. Modelle mit beiden Preisen auf null bleiben bei erfüllten übrigen Limits nutzbar. Fehlende Preise gelten als unbekannt.
- **Abrechnung im Chat** verwendet den beim Auftragsstart gespeicherten Tarif. Das gilt auch bei späterer Änderung oder Sperrung des Modellprofils. Vollständige Anbieterwerte für Eingabe und Ausgabe ersetzen die Reservierung. Fehlen verlässliche Werte, wird die Nutzung als Schätzung geführt. Bei Abbruch vor dem Versand wird der Platz freigegeben. Der normale Auftragseingang prüft jedes Vergleichsmodell zusätzlich unter derselben Schreibsperre.
- **Audit** filtert bis zu 250 Einträge lokal nach Aktion oder Konto. Einen zwölfstelligen hexadezimalen Supportcode aus einer Fehlermeldung vollständig einfügen. Bei einer Nachricht mit abschließendem `· Code` übermittelt die Suche nur den Code. Die Codesuche prüft alle noch aufbewahrten Ereignisse unabhängig vom Zeitfenster. Eine eindeutige Zuordnung liefert Zeitpunkt, Kategorie und nächste Prüfschritte. Bei mehreren Treffern den Zeitpunkt abgleichen. Nach Ablauf der Aufbewahrungsfrist oder bei nicht schreibbarer Datenbank kann der Nachweis fehlen. Bei den Worker-Prüfungen erscheinen die erste Beobachtung und spätere Statuswechsel im Audit. Die Anzeige unter **Zustand** beruht auf der jeweils letzten manuellen Prüfung.
- **Diagnose** verlangt eine kürzlich bestätigte Administratorsitzung. Der Server erstellt die Datei neu aus explizit zugelassenen Systemmesswerten, nach Währung zusammengefassten Buchungen, Statuszählern und gegebenenfalls Zeitpunkt und Kategorie des gesuchten Ereignisses. Kennungen, Supportcodes, Einzelbuchungen, Namen, Adressen, freie Fehlermeldungen und Inhalte fehlen. Der Export wird unter `ops.diagnostics` protokolliert. Vor dem Weitergeben auch aggregierte Beträge und Zeitangaben prüfen. Insbesondere bei kleinen Nutzerzahlen können sie Rückschlüsse erlauben.

Die [isolierten Diagnosetests](../tests/test_ops_diagnostics.py) prüfen Warteschlangen, Zeitüberschreitungen, die Erholung lokaler Dienste, Aufbewahrung, historische Gruppen und den Umfang der Exportdatei. Der [Browserlauf](../tests/adminreview/access.spec.ts) prüft zusätzlich die Ansicht, die Codesuche und den tatsächlich heruntergeladenen Inhalt.

## Sicherung, Wiederherstellung und Rückweg

### Einen prüfbaren Satz anlegen

Ein aktives Administratorkonto ist Voraussetzung. Einen geschützten Terminalzugang verwenden. `ops` startet aus dem Web-Image ohne Netzwerk und ohne Webserver. Für jeden Lauf neue Namen wählen. Ein vorhandenes Archiv wird nie überschrieben. Für den Schlüssel ein eigenes langes, zufälliges Passwort verwenden. Für Sicherung und späteren Rechtestand wird dasselbe Archivpasswort benötigt. Keine Passwörter in der Shell-Kommandozeile, in Compose, im Browserverlauf oder in Logs hinterlegen.

```sh
docker compose run --rm ops doctor
docker compose run --rm ops key-backup /backups/tresor-01.cvk
docker compose run --rm ops backup /backups/daten-01.cba
docker compose run --rm ops verify /backups/daten-01.cba
docker compose run --rm ops checkpoint /backups/rechte-01.cbp
docker compose run --rm ops verify /backups/rechte-01.cbp --policy
docker compose run --rm ops drill /backups/daten-01.cba --policy /backups/rechte-01.cbp --vault /backups/tresor-01.cvk
```

`doctor` prüft Integrität, Fremdschlüssel, Schema, aktives Administratorkonto und Entschlüsselbarkeit der Tresoreinträge. `verify` authentifiziert und öffnet das Archiv in einem privaten temporären Verzeichnis und prüft Datenbank und Zugehörigkeit zur Instanz. In der Verwaltung unter Sicherungen stehen Zeitstempel, Größen und Ereignisse. Eine ausgelagerte Kopie muss der Betreiber selbst prüfen.

`drill` prüft die drei Archive zusammen. Zuerst wird das Datenpasswort, danach das getrennte Passwort des Tresorarchivs abgefragt. Die Probe stellt in einem temporären Verzeichnis einen Offline-Stand her. Sie kontrolliert Schema, Fremdschlüssel, Tresor, gesperrte Zeitpläne und die Abwesenheit von Sitzungen, Tickets, Freigabelinks, Versandaufträgen und abgeleiteten Suchindizes. Es wird kein Anwendungsdienst gestartet. Nach dem Entfernen der Testkopie wird ausschließlich ein Erfolgsnachweis in der laufenden Instanz erfasst. Daten- und Rechtestand sind in der Verwaltung nachvollziehbar. Eine neue Sicherung oder ein neuer Rechtestand erfordert eine neue Probe. Den vorübergehend benötigten Speicherplatz vorab prüfen.

- **Daten** umfassen den konsistenten SQLite-Stand einschließlich der WAL-Änderungen. Dateiversionen, Chats, gespeicherte Anker, Konten, Erinnerungen, Zeitpläne und die verschlüsselten Tresoreinträge sind enthalten. Sitzungen, persönliche API-Tokens, Tickets einschließlich einer Anbieter-Vorbelegung, vorbereitete Aktionen, Entwürfe, öffentliche Textlinks, Gerätebindungen, temporäre Objekte und Papierkorb fehlen absichtlich. Abgeleitete Suchindizes werden bei Bedarf wieder aufgebaut. Eine bloß vorbelegte Ersteinrichtung ohne aktives Administratorkonto lässt sich weder sichern noch als Rechtestand anwenden.
- **Rechte und Löschungen** sind ein separater verschlüsselter Stand mit Konten, Passwort-Hashes, Gruppen, Richtlinien, Berechtigungen, Zeitplänen, Ausführungen, Konfiguration, Ressourcen-IDs und Prüfsummen von Erinnerungstexten. Er enthält keine Dateiblöcke oder Gesprächstranskripte. Ausschlüsse aus dem Modellkontext bleiben erhalten, auch bei Erinnerungen, die erst nach der Datensicherung aus einer Nachricht übernommen und wieder vergessen wurden. Dieser Stand ist sensibel. Nach Widerrufen, Löschungen, Kontenänderungen und Auftragsläufen erneuern und auslagern.
- **Tresorschlüssel** wird getrennt verschlüsselt. Nach Schlüsselwechsel erneut sichern. Die Schlüsselkopie zeitnah getrennt von Daten und Rechtearchiv verwahren. Ohne den passenden Schlüssel können auch die verschlüsselten Anbieterdaten im Archiv nicht gelesen werden.

Die Software nutzt die [SQLite-Backup-API](https://www.sqlite.org/backup.html), bereinigt die Kopie und führt `VACUUM` aus. Das versionierte Format nutzt [Argon2id](https://cryptography.io/en/latest/hazmat/primitives/key-derivation-functions/#argon2id) mit 64 MiB, drei Durchläufen, vier Spuren und zufälligem Salz sowie [AES-256-GCM](https://cryptography.io/en/latest/hazmat/primitives/symmetric-encryption/#cryptography.hazmat.primitives.ciphers.modes.GCM) mit zufälliger 96-Bit-IV und authentifiziertem Kopf. Der Datenbankleser sieht erst die vollständig geprüfte Kopie. Temporäre Klartextdateien entstehen auf dem geschützten Datenlaufwerk. Ausreichend Platz für mehrere Datenbankkopien, wachsende WAL-Datei und das Archiv einplanen. Nach einem harten Abbruch können private Verzeichnisse `.chatbob-stage-*` oder `.chatbob-recovery-*` zurückbleiben. Diese nur bei gestoppter Wartung identifizieren und nach gesonderter Prüfung entfernen. Keine verlässliche physische Löschung auf SSDs oder in Snapshots voraussetzen.

Für eine sichere Passwort-Pipe gibt es `--stdin` mit einer UTF-8-Zeile pro Passwort. Der Normalfall ist die verdeckte interaktive Eingabe. Einrichten einer automatischen Rotation bleibt dem Betreiber vorbehalten. Beispiel einer Aufbewahrungsregel für einen privaten Server sind sieben tägliche und vier wöchentliche Generationen. Abgelaufene Kopien und alle zugehörigen externen Snapshots in die Löschplanung einbeziehen. Die App löscht externe Archive nicht.

### Auslagern

Ein Docker-Volume allein übersteht keinen Verlust des Hosts. Für benannte Volumes lässt sich ein gestoppter Wartungscontainer zum Kopieren verwenden. Zielverzeichnisse auf geschützten externen Datenträgern vorher anlegen. Im Beispiel sind `D:` und `E:` getrennte Ziele.

```powershell
docker compose --profile maintenance create --no-build ops
docker compose --profile maintenance cp ops:/backups/daten-01.cba D:\Archiv\daten-01.cba
docker compose --profile maintenance cp ops:/backups/rechte-01.cbp D:\Archiv\rechte-01.cbp
docker compose --profile maintenance cp ops:/backups/tresor-01.cvk E:\Tresor\tresor-01.cvk
```

Für einen Rücktransport die Argumentreihenfolge von `cp` umkehren und einen freien Dateinamen wählen. UID 10001 muss die Kopie lesen können. Bei Bind-Mounts direkt mit dem geschützten Archivverzeichnis arbeiten. Den Betriebsschlüssel und das Passwort separat absichern.

### Datenbestand intakt, ältere Sicherung benötigt

1. Zugang am Proxy sperren, laufende Aufträge prüfen und kurz vor Wartung einen aktuellen Sicherungssatz erstellen. Den App-Dienst vor dem Abgleich anhalten. Bis zum Abschluss keine zweite App am selben Datenbestand starten.
2. In einem **neuen** Slot wiederherstellen und prüfen. Im Beispiel liegt das Ziel unter `/data/recovered01`.

```sh
docker compose stop app
docker compose run --rm ops restore /backups/daten-01.cba --to /data/recovered01
docker compose run --rm -e CHATBOB_DATA=/data/recovered01 ops doctor
```

3. In `.env` `CHATBOB_SLOT=recovered01` eintragen, mit `docker compose up -d --no-build --wait` starten und zunächst intern testen. Ausgelagerte Dienste über ihre Compose-Dateien ergänzen. Nach erfolgreicher Anmeldung Dateiversionen, Gruppen, Gedächtnis, gesperrte Ressourcen, Zeitpläne und Ausführungen stichprobenartig prüfen. Frühere Sitzungen und API-Tokens bleiben ungültig.
4. Zugriff erst nach Abschluss dieser Prüfung freigeben. Der vorherige Slot bleibt erhalten. Dessen Aufbewahrung und späteres Entfernen gesondert planen.

Der Abgleich übernimmt aktuelle Konten samt Zugangsdaten, Berechtigungen, Gruppen und Kontingentverbrauch. Ein erst nach dem Snapshot hinzugekommener Administrator kann sich damit anmelden. Verbindungsfreigaben, Aufgaben und Ausführungsstände werden mit den archivierten Objekten abgeglichen. Nicht mehr vorhandene Anbieter werden aus der Dienstzuweisung entfernt. Zielbindungen und Warteschlangen für Browser-Push und E-Mail entfallen. Aufgaben über diese Kanäle bleiben pausiert, bis sie mit neu geprüften Zielen eingerichtet werden. Entfernte oder verschobene Ressourcen und gelöschte oder inzwischen geänderte Erinnerungen fallen heraus. Eine ältere Korrektur wird damit nicht wieder sichtbar. Nach dem Snapshot neu hinzugekommene Nutzinhalte lassen sich aus ihm nicht rekonstruieren. Laufende Nachrichten gelten als unterbrochen. Unsichere Wirkungen externer Aufrufe am Ziel prüfen. Bei vorhandener Quelldatenbank ist ein mitgelieferter früherer Rechtestand gesperrt.

### Verlust der Datenplatte

Auf einem isolierten Ersatzhost das zum Archiv passende Image bereitstellen, etwa über `docker compose build app office`. **Die App noch nicht starten.** Archive wie oben zurückkopieren. Die Quelldatenbank darf in dem konfigurierten Slot noch nicht existieren. Ohne die aktuelle Datenbank wird ein mindestens so neuer verschlüsselter Rechte- und Löschstand derselben Installation benötigt.

```sh
docker compose run --rm ops restore /backups/daten-01.cba --policy /backups/rechte-01.cbp --vault /backups/tresor-01.cvk --to /data/recovered01
docker compose run --rm -e CHATBOB_DATA=/data/recovered01 ops doctor
```

Danach den neuen Slot wie oben auswählen. Der Offline-Weg pausiert aktive Zeitpläne. Rechte, Löschungen und bereits zugestellte Aktionen **seit dem letzten erhaltenen Rechtestand** kann ein verlorener Server nicht bezeugen. Bei unklarem Stand gesperrt bleiben, Änderungen anhand unabhängiger Nachweise nachziehen und betroffene Zugangsdaten erneuern. Dann Aufgaben einzeln neu planen und erst nach dieser Prüfung freigeben. Externe Systeme können bereits angenommene Aufrufe ausgeführt haben.

### Upgrade und Rückkehr zur vorherigen Version

**Von 0.7.1 auf 0.8.0 bleibt das Datenbankschema bei 3.** Der neue Server ergänzt beim Start fehlende optionale Tabellen wie `library_visits` für die persönliche Dateiliste. Bestehende Fristen bleiben erhalten. Bei neu eingeführten Fristen gelten 30 Tage für Dateiaufrufe und keine automatische Altersgrenze für Suchindizes. Ein älterer Server kann denselben Schemawert akzeptieren, ohne die neuen Berechtigungen und Richtlinien durchzusetzen. Der Rückweg benötigt deshalb einen eigenen, vor dem Update gesicherten Stand.

Für historische Versionen gilt eine zusätzliche Sperre. Version 0.1.1 verwendet Schema 1, Version 0.1.2 Schema 2. Beide werden beim Start mit der neuen App auf Schema 3 migriert. Die beiden älteren Programme weisen Schema 3 ab. Die [lokale Wiederherstellungsprobe](UPGRADE-CHECKS.md) trennt diese Prüfungen vom Wechsel zwischen Versionen mit demselben Schema.

#### Vor dem Wartungsfenster

- **Inventar festhalten.** Web- und Office-Image mit ihrer unveränderlichen ID, Projektname, Pfade, Slot, aktive Profile, öffentliche Adresse und Zertifikat prüfen. Vorhandene Bind-Mounts oder Volumes müssen unverändert erreichbar und für UID/GID 10001 geeignet sein. Bei einem neuen Arbeitsordner den bisherigen Compose-Projektnamen explizit beibehalten, damit Compose dieselben benannten Volumes verwendet. Erscheint unerwartet die Ersteinrichtung, die App stoppen und Zuordnung, Pfade und Slot prüfen.
- **Kapazität prüfen.** Die [Übersicht der Dienste](COMPONENTS.md#kapazität-vor-einem-update) zeigt die Compose-Grenzen. Neben laufenden Daten und alten Images werden neue Images, verschlüsselte Archive und vorübergehend entpackte Arbeitskopien benötigt. `docker compose run --rm ops doctor` nennt unter `free` die verfügbaren Bytes am Datenpfad. Speicherplatz des Archivziels und des Docker-Speichers getrennt prüfen.
- **Fälligkeiten klären.** Der Start der App aktiviert auch Zeitpläne und die Zustellwarteschlange. Eine Sperre am Browser-Proxy blockiert ausgehende Zustellungen nicht. Laufende Aufträge und offene Übergaben vor dem Stopp prüfen. Bei einem Wartungsfenster ohne Zustellungen betroffene Aufgaben vorher pausieren und die Wiederaufnahme abstimmen. Eine Probe mit einer Kopie ausschließlich mit gesperrtem Netzausgang durchführen.
- **Betriebsart beibehalten.** Die folgenden Beispiele gelten für den lokalen Compose-Build. Bei TLS- und Sprachprofilen denselben Satz an `-f`-Dateien, beim Code-Dienst `--profile code` verwenden. Bei fertigen Images beide Zielversionen vorab unter getrennten Namen bereitstellen, in `CHATBOB_IMAGE` und `CHATBOB_OFFICE_IMAGE` festlegen und den Build-Schritt auslassen. Für [Unraid](UNRAID.md) die bestehende Konfiguration aktualisieren.

Quellstand, Lockdateien, ursprüngliche `.env` ohne Geheimnisse, Image-IDs und aktive Slots festhalten. Im folgenden Beispiel lautet der Compose-Projektname `chatbob`. Bei einem abweichenden Namen die tatsächlichen Image-Namen aus `docker compose images` einsetzen. Die Rückfall-Tags pro Upgrade eindeutig wählen.

1. Zugriffe am Proxy sperren und laufende Aufträge abschließen lassen. Mit `docker compose stop app` den Anwendungsdienst anhalten. Bis zur Freigabe keine zweite App an diesem Bestand starten.
2. **Mit der bisherigen Version** die Daten, das Rechtearchiv und den separat geschützten Tresorschlüssel sichern. Den vollständigen Satz mit `verify` und `drill` prüfen und getrennt auslagern. Den Zeitpunkt der Sicherung notieren.
3. Die bisherigen Images unter einem eindeutigen Namen behalten. Neues Image bauen oder die geprüften neuen Images bereitstellen. Auch die Wartungsbefehle müssen danach zum neuen Web-Image gehören.

```sh
docker compose images
docker image tag chatbob-web:local chatbob-web:before-01
docker image tag chatbob-office:local chatbob-office:before-01
docker compose build app office
docker compose up -d --no-build --pull never --wait
docker compose run --rm ops doctor
```

4. Vor der Freigabe Schema 3 in `doctor`, Anmeldung, Gruppenrechte, Dateiversionen, Verläufe, Gedächtnis und Aufgaben prüfen. Migrationen akzeptieren den Initialstand 0 und die Schemata 1, 2 und 3. Eine neuere Version wird abgewiesen. Bei einem Fehler in der Migration wird die Transaktion zurückgenommen.
5. Den neuen vollständigen Sicherungssatz erstellen, prüfen und auslagern. Für ältere Inhaltsarchive darf der aktuelle Rechtestand genutzt werden. Das Rechtearchiv muss mindestens so neu wie das Inhaltsarchiv sein und mindestens dessen Schemaversion aufweisen. Bei intakter Datenbank immer den oben beschriebenen direkten Abgleich verwenden.

**Freigabe für 0.8.0.** In einem neu geladenen Browserfenster den bisherigen Ursprung einschließlich Präfix verwenden. Die Boot-Antwort unter `<Präfix>/api/boot` muss die vorgesehene Programmversion zeigen. Unter **Verwaltung → Zustand** eventuelle Ausfälle, die verfügbaren Auftragsplätze und den freien Speicher prüfen. Mit einem Testkonto die geerbte Modellberechtigung, ein weiterhin gesperrtes Objekt sowie die ältere und die aktuelle Version einer Testdatei vergleichen. Projektaufgaben, örtlich beschränkte Inhalte und Pausen kontrollieren. Bei gemeinsamen Geldlimits ältere unzuordenbare Beträge oder mehrere Währungen getrennt prüfen. Erst nach bestandener Probe den Zugang öffnen und bewusst pausierte Aufgaben bei Bedarf wieder aktivieren.

#### Rückweg vor Wiederöffnung

Den App-Dienst anhalten, den aktualisierten Slot schützen und die vorherigen Compose-Dateien wieder verwenden. Im Beispiel stammen `daten-01.cba`, `rechte-01.cbp` und `tresor-01.cvk` aus dem bestätigten Wartungsfenster **vor** der Migration. Für dieses Beispiel in `.env` die beiden früheren Images als `CHATBOB_IMAGE=chatbob-web:before-01` und `CHATBOB_OFFICE_IMAGE=chatbob-office:before-01` setzen. Für den Offline-Lauf einen unbenutzten Quellpfad und einen separaten, noch nicht existierenden Zielpfad wählen.

```sh
docker compose run --rm -e CHATBOB_DATA=/data/unbenutzt-01 ops restore /backups/daten-01.cba --policy /backups/rechte-01.cbp --vault /backups/tresor-01.cvk --to /data/rollback-01
docker compose run --rm -e CHATBOB_DATA=/data/rollback-01 ops doctor
```

Im alten Compose-Projekt `CHATBOB_SLOT=rollback-01` wählen. Mit `docker compose up -d --no-build --pull never --wait` bei gesperrtem Zugang starten. Nach der Offline-Rückkehr sind Zeitpläne pausiert. Fälligkeiten und mögliche Zustellungen der Zwischenzeit kontrollieren. Bei einem Rückweg auf 0.7.1 die tatsächlich geladene Programmversion sowie den Zielpfad zusätzlich zum Schema prüfen. Nur die historischen Versionen 0.1.1 und 0.1.2 kennen die Zugriffsregeln für Gruppenräume und die Tabellen für Projektnotizen und Ereignisquellen noch nicht. Version 0.1.1 kennt zudem die Datenschutzregeln aus Schema 2 noch nicht. Die Schemaversion niemals manuell herabsetzen.

**Falls seit der Sicherung Nutzeränderungen, Sperren, Löschungen, neu gesetzte lokale Beschränkungen oder Zustellungen erfolgt sind, darf der frühere Stand nicht ungeprüft wieder online gehen.** Dieser Stand enthält ausschließlich die damaligen Entscheidungen. Zur Erhaltung der neueren Schutzregeln das frühere Inhaltsarchiv mit dem aktuellen Programm und dem jüngsten Rechtestand in einen neuen Schema-3-Slot einspielen. Für eine zwingende Rückkehr zu 0.1.1 oder 0.1.2 den getrennten Stand isoliert halten, bis alle Änderungen nachvollzogen sind und Schutzregeln, die dort nicht durchsetzbar sind, anderweitig sichergestellt wurden.

Gruppenbeiträge und alle gesicherten Notizrevisionen gehören zum Inhaltsarchiv. Das Rechtearchiv enthält keine Projektnotiztexte. Die momentane Anwesenheit ist flüchtig. Nach der Wiederherstellung sind eingehende Ereignisquellen deaktiviert und ihre Schlüssel entfernt. Ereignisquellen bei Bedarf ausdrücklich neu einrichten und die sendende Seite mit den neuen Schlüsseln versehen.

Persönliche [Leseregeln und Konnektorabrufe](CONNECTORS.md) müssen nach einer Wiederherstellung erneut freigegeben werden. Die Bereinigung entfernt befristete Leseregeln, offene Freigaben, Aufrufergebnisse und deren Suchindizes aus der Kopie. Damit kann eine ältere Sicherung keinen bereits widerrufenen Leseauftrag reaktivieren. Bereits gespeicherte Chatantworten bleiben Teil des Inhaltsarchivs.


## Datenmodell und Grenzen der Wiederherstellung

Prüfe nach einem Rückfall unter **Aufgaben** die überwachten Dateien. Hatte die Instanz nach der gesicherten Fassung bereits neuere Werte geprüft, kann die zugehörige Dateiversion im eingespielten Archiv fehlen. In diesem Fall entfernt Chatbob ungültige Verweise. Bei fehlendem Vergleichsstand pausiert die Überwachung. Auch eine ältere Rechtekopie ohne den nötigen Versionsnachweis löst diesen Schutz aus. Vergleiche die wiederhergestellte Stelle und setze die Aufgabe erst dann fort. Der aktuelle Stand bildet die neue Vergleichsgrundlage. [Ablauf und Prüfung](UPGRADE-CHECKS.md#dateiverweise-nach-wiederholter-rücksicherung)

Die Integritätsprüfung kontrolliert die Vollständigkeit des Tresors für aktive externe Verbindungen, vertrauliche OIDC-Clients und aktiviertes Browser-Push. Ein fehlender zugehöriger Schlüssel bricht die Sicherung oder Wiederherstellung ab. Vor dem nächsten Versuch den betroffenen Dienst kontrolliert neu konfigurieren oder deaktivieren und erneut prüfen. Zugangsdaten gehören nicht ins Protokoll.

Die persönliche Liste zuletzt geöffneter Dateien wird bei Kontolöschung geleert und weder in den Rechtestand noch in die Datensicherung übernommen. Beim Wiederherstellen bereinigt der Server auch ältere Sicherungen. Die Wiederherstellungsprobe prüft die leere Zugriffsliste. `tests/test_account_revisions.py` verifiziert zusätzlich, dass gleichnamig neu erstellte Gruppen keine historischen Freigaben erhalten.

Eine SQLite-Datei repräsentiert eine Instanz. Der persönliche Arbeitsbereich entsteht aus der Identität, der Eigentümerschaft und den gültigen Freigaben. Ein Teamprojekt ist eine Ressource mit eigenen Zugriffsregeln. Das [Schema](../server/schema.sql) und die [Rechteprüfung](../server/policy.py) legen die technischen Beziehungen fest.

| Bereich | Beziehung und Lebenszyklus |
|---|---|
| Identität und Sitzung | `accounts` trägt Status, Rolle und lokale bzw. verknüpfte Identität. `sessions` ordnet Browser und beschränkte API-Zugänge genau einem Konto zu. `tickets` hält kurzlebige Vorgänge. Anmeldung, Sperre und Löschung werden in der [Kontenverwaltung](ACCOUNTS.md) beschrieben. Alte Sitzungen überstehen keine Wiederherstellung. |
| Richtlinie, Gruppen und Freigabe | `settings` enthält Instanzregeln. `members` ordnet Konten den `groups` zu. Übergeordnete Gruppen vererben Rechte und Limits. `grants` bezieht sich auf ein Objekt, eine Zielgruppe und erlaubte Aktionen. Eigentümer, Projekt, Ablauf, lokale Beschränkungen und Kontostatus begrenzen die Nutzung. `public_links` enthält ausdrücklich freigegebene Textstände und wird nie zurückgesichert. |
| Verbindungen und Modelle | `resources` unterscheidet Objekttypen. Die Modellkonfiguration verweist auf die Verbindung, enthält die exakte Modellkennung und Fähigkeitseinschätzungen. Der verschlüsselte Zugang in `vault` ist an die Ressource gebunden. Der Schlüssel liegt getrennt. Eine Modell-ID allein ist kein Zugriffsrecht. |
| Chat, Zweig und Auftrag | Ein Chat ist eine Ressource. `messages.parent` bildet die Vorgängerkette des aktiven Zweigs. `jobs` verbindet Antwort, Auftrag, Sitzung, Modell und Abhängigkeiten. Auf `waiting` und `running` folgen je nach Ergebnis `done`, `stopped`, `failed` oder `interrupted`. Beim Neustart bleibt der bestätigte Teilstand sichtbar. Ein anderer Zweig oder ein neuer Versuch benötigt einen eigenen Auftrag. |
| Datei, Wissen und Änderung | `versions` bewahrt Originalbytes, Prüfsumme, Autor und Textanker je Objekt und Revision. Die Auswahl im Anfragekontext nennt Version und Anker. `knowledge_index` ist ein abgeleiteter Cache pro Konto und Version. `edits` bindet offene Vorschläge an Konto und Basisversion. Übernahme prüft die Revision erneut. Eine bestätigte Änderung erzeugt eine weitere Version oder eine separate Kopie. Verwerfen entfernt keine bestätigte Version. |
| Werkzeuge und Medien | `approvals` verbindet die Freigabeentscheidung mit Konto, Objekt, Revision, Parametern, Ablauf und Ergebnis. Ein laufender Vorgang hat bei unklarem Ausgang nach dem Neustart den Zustand `unknown`. Vorbereitetes wird aus Sicherungen entfernt. `media_jobs` wird nicht erneut eingereiht. Bereits gespeicherte Ergebnisse sind eigene Ressourcen. |
| Gedächtnis | `memories` sind kontogebunden und können eine Quelle oder ein Ablaufdatum haben. `memory_flags` speichert Pausen, lokale Beschränkung und die automatische Herkunft. `history_index` enthält nur Verweise und Erstellungszeiten. Beim Vergessen bleiben historische Nachrichten sichtbar, betroffene Kontextstellen werden ausgeschlossen. [Prüfung und Grenzen](MEMORY-CHECKS.md). |
| Aufgaben | `tasks` und `task_versions` enthalten Termine und Quellen. `runs` ist pro Aufgabe und Fälligkeit eindeutig. `notifications`, `task_channels` und `task_outbox` verbinden Ereignis, Empfänger und Versand. Ohne aktuellen Nachweis werden Zeitpläne pausiert und Zustellziele müssen neu bestätigt werden. |
| Abrechnung und Audit | `usage` enthält je Auftrag Identität, Modell, Zeitpunkt, reservierte bzw. abgerechnete Zähler und Messwerte. Für die Wiederherstellung gilt der jüngere Verbrauchsstand. `audit` erfasst Zeitpunkt, Akteur, Ziel, Aktion, Ergebnis und gegebenenfalls Supportcode. Wartung am Server ist am Präfix `ops.` erkennbar. Ein wiederhergestelltes Archiv enthält seine frühere Audit-Historie und den Wiederherstellungsvermerk. Bei Bedarf zuvor neuere Nachweise getrennt aufbewahren. |

Die Wiederherstellung kombiniert frühere Inhalte mit dem aktuell verfügbaren Rechte- und Löschstand. Gelöschte oder inzwischen anders zugeordnete Ressourcen, zurückgezogene Rechte und vergessene Erinnerungen bleiben gesperrt. Nach der Sicherung erstellte Dateien und spätere Textänderungen sind daraus nicht rekonstruierbar. Ein Rechtearchiv ersetzt keine aktuelle Datensicherung.

## Voraussetzungen, Dienste und Datenflüsse

| Funktion | Erforderlich, Netz und Daten | Verhalten bei Ausfall |
|---|---|---|
| Web-App und Chat | Browser mit JavaScript, `app`, lokaler SQLite-Speicher und ein explizit erlaubtes Modellziel für Antworten. Web-App und Assets kommen vom eigenen Host. Modell-ID, Systemkontext, ausgewählte Nachrichten und freigegebene Anhänge gelangen an das Ziel. Schlüssel bleiben serverseitig. | Bei Ausfall des Servers ist die Oberfläche nicht nutzbar. Ohne Modellziel bleiben Verwaltung und lokale Daten verfügbar. |
| Office | DOCX, XLSX und PPTX werden serverseitig gelesen und versioniert. Der zusätzliche Dienst `office` erhält ausgewählte Dokumentbytes für PDF-Ausgabe oder Konvertierung und Seitenbilder für OCR. Transport ausschließlich per Socket. | Konvertierung, Office-PDF-Ausgabe und OCR fehlen bei gestopptem Worker. Chat und gespeicherte Originale bleiben erreichbar. |
| Medienanalyse | Im isolierten Office-Container extrahiert FFmpeg aus ausgewählten Audio- und Videodateien begrenzte Tonspuren oder Einzelbilder. Die Quelle und das Ergebnis durchlaufen den lokalen Socket. Temporäre Arbeitsdateien liegen im RAM-Dateisystem des Workers. | Ohne den Dienst entfallen Extraktion und darauf aufbauende Analysen. Die gespeicherten Originale bleiben erhalten. |
| Sprache | Für lokale Spracherkennung und Ausgabe `docker compose -f compose.yaml -f deploy/voice/compose.yaml up -d --build --wait`. Interne Verbindung `http://voice:8189/v1` und Dienste `vosk-small` und `espeak-ng` einrichten. Das optionale Sprachimage enthält deutsche und englische Modelle und arbeitet auf der CPU. Alternativ einen freigegebenen Sprachdienst zuweisen. | Ohne STT kein Transkript, ohne TTS keine Audioausgabe. Texteingabe bleibt möglich. Mikrofon-WAV und Ausgabetext erreichen den jeweils gewählten Dienst. Bewusst hochgeladene Audiodateien zählen als Dateien. |
| Suche und Index | Lokale Extraktion speichert Textanker mit der jeweiligen Dateiversion. PDF und Bilder können OCR benötigen. Für optionale semantische Verarbeitung erhalten konfigurierte Embedding- und Reranking-Dienste Textabschnitte bzw. Suchanfragen. | Bei Fehlern die lokale Extraktion, Berechtigungen und zugewiesenen Modelle prüfen. Der gewöhnliche Textchat benötigt keinen Suchdienst. |
| Websuche, Medien, Werkzeuge | Nur eingerichtete und freigegebene Ziele. Suchbegriffe, Werkzeugparameter oder Medieninhalte verlassen entsprechend der Aktion die Instanz. Eingangs- und Zielprotokolle der Betreiber selbst prüfen. | Externe Funktion kann fehlschlagen. Bei unklarer Wirkung erst die Gegenseite prüfen. Keine blinde Wiederholung. |
| [Code](CODE.md) | `docker compose --profile code up -d --build --wait` aktiviert den optionalen Worker. Der Dienst verarbeitet bestätigte Python- oder JavaScript-Programme mit WASI, ohne Netzwerk und ohne Zugriff auf Daten- oder Archivvolumes. Der Container erhält 384 MiB RAM, 1 CPU, höchstens 32 Prozesse und 16 MiB temporären Speicher. | Bei Ausfall bleibt Chat verfügbar. Erst zusätzliches Freischalten in der Verwaltung und das Gruppenrecht für Code ermöglichen die Ausführung. |
| Aufgaben | Interne Benachrichtigungen verbleiben in der Instanz. Optional können verifizierte Ziele und die eingerichteten Zustelldienste eine Benachrichtigung per Browser-Push oder E-Mail erhalten. | Übermittlungsstatus am Auftrag prüfen. Nach einer Wiederherstellung Zielbindungen neu bestätigen, anschließend Zeitplan und Kanal prüfen. |
| Wartung und Proxy | `ops` erhält Daten und Archive nur während expliziter Wartung. `tls` terminiert optional HTTPS und sieht somit die übertragenen Inhalte. Sein Standardprotokoll enthält keine Zugriffsliste. | Ein ausgefallener Proxy verhindert externen Zugriff. `ops` wird im Normalbetrieb nicht benötigt. |
| Anmeldung | Lokale [Konten](ACCOUNTS.md), Sitzungscookies und optional ein explizit konfigurierter [OIDC-Anbieter](SSO.md). | Lokale Anmeldung mit Passwort und gegebenenfalls zweitem Faktor bleibt unabhängig vom Identitätsanbieter. |

**Build-Netz** umfasst je nach Auswahl Docker Hub, GHCR für uv, npm-Registry, Python-Paketindex und -Dateihosts, Debian-Paketquellen sowie `alphacephei.com` für das Sprachimage und GitHub-Release-Dateien und `raw.githubusercontent.com` für das Code-Image. Die Dockerfiles beziehen nur Abhängigkeiten und lokale Projektdateien gemäß Build-Kontext. BuildKit, Paketquellen und vorhandene Mirrors unterliegen der eigenen Netz- und Vertrauenskonfiguration. Der laufende Browser braucht keine externen Schrift- oder JavaScript-CDNs. Die Konfiguration des eigenen Modellanbieters bestimmt dessen mögliche Weiterleitung. Keine pauschale Datenschutz- oder Rechtszusage.

**Aufbewahrung** nach Vorgabe im aktuellen Schema. Temporäre Ressourcen laufen nach einer Stunde ab. Papierkorb und Bibliotheksöffnungen standardmäßig 30 Tage, Entwürfe und Änderungsvorschläge 14 Tage, Audit und Benachrichtigungen 90 Tage. Suchindizes haben standardmäßig kein zeitgesteuertes Ablaufdatum. Unter **Richtlinien → Löschvorschau aktualisieren** die Auswirkungen einschließlich abhängiger Versionen vor einer Verkürzung prüfen. Der Prozess räumt beim Start und anschließend etwa einmal pro Minute auf. Aktive Inhalte, Dateiversionen und zugehörige Textanker bleiben bis zur Löschung erhalten. Die [Daten- und Zustandsmatrix](DATA.md) enthält Regeln, Exportumfang, Empfänger und gesondert zu planende Löschungen einschließlich ausgelagerter Kopien.

Unter **Verwaltung → Sicherungen → Automatische Bereinigung** stehen Zeit und Dauer des letzten abgeschlossenen Durchlaufs, direkt gelöschte Datensätze sowie Änderungen einschließlich abhängiger Inhalte. Die letzte tatsächliche Löschung bleibt nach Kategorien aufgeschlüsselt. Die Statistik enthält keine Dateinamen oder Kontokennungen und wird in derselben Transaktion wie die Löschung geschrieben. Nach drei Minuten ohne neuen Nachweis erscheint ein Hinweis auf Dienst und Serverzeit. Die Fristen lassen sich unter **Richtlinien** ändern. Der Status belegt ausschließlich die Datenbankpflege dieser laufenden Instanz. Die Verfügbarkeit ausgelagerter Kopien, die physische Löschung auf Datenträgern und externe Systeme kann er nicht prüfen.

### Komponenten und Lizenzen

Die [Komponentenübersicht](COMPONENTS.md) ordnet jedem Betriebsdienst Netzwerkziele, persistente Daten und Ausfallfolgen zu. Sie nennt alle 64 direkten Python- und Webpakete einschließlich Entwicklungswerkzeugen einzeln. Der [automatisierte Abgleich](../tests/test_ops_components.py) prüft diese Versionsangaben gegen beide Sperrdateien.

Die installierten direkten Paketversionen stammen aus [uv.lock](../uv.lock), [pyproject.toml](../pyproject.toml) und [package-lock.json](../package-lock.json). Bei Änderungen die Paketmetadaten und mitgelieferten Lizenztexte erneut prüfen. Die Tabelle nennt die für diesen Stand verwendeten Versionen. Das Betriebssystem enthält weitere Bibliotheken. Deren Hinweise liegen im Debian-Image unter `/usr/share/doc/*/copyright`. Die App-Basisimages und Nginx sind per Digest gebunden. Debian-Pakete werden im Build aus den dann aktuellen Paketquellen installiert. Für bitgleiche Rückkehr die Images selbst erhalten.

| Bereich | Paketstände | Lizenzhinweise |
|---|---|---|
| Betrieb | Docker Engine, Compose und BuildKit, Linux-Container, Debian trixie | Moby, Compose und BuildKit Apache-2.0 mit zusätzlichen Komponenten. Docker Desktop hat eigene [Nutzungsbedingungen](https://www.docker.com/legal/docker-subscription-service-agreement/). Debian enthält unterschiedliche Lizenzen. |
| App-Prozess | CPython 3.12, SQLite 3.46.1 im Test, FastAPI 0.170.1, Uvicorn 0.58.0, python-multipart 0.0.37 | PSF, SQLite Public Domain, MIT, BSD-3-Clause, Apache-2.0 |
| HTTP und Schemata | aiohttp 3.14.5, httpx 0.29.0, jsonschema 4.26.0, Beautiful Soup 4.15.0 | Apache-2.0 und MIT, BSD-3-Clause, MIT, MIT |
| Schlüssel und Anmeldung | cryptography 51.0.1, argon2-cffi 25.1.0, PyOTP 2.12.5, PyJWT 2.15.1, pyzipper 0.4.0, qrcode 8.3.1 | Apache-2.0 oder BSD-3-Clause, viermal MIT, BSD-3-Clause |
| Zeitpläne | python-dateutil 4.0.0, tzdata 2026.6 | BSD-3-Clause, Apache-2.0 |
| Browser-Push | http-ece 1.2.3 | MIT |
| Office-Formate | openpyxl 3.1.5, python-docx 1.2.0, python-pptx 1.0.2, lxml 6.2.1, defusedxml 0.7.1 | dreimal MIT, BSD-3-Clause, PSFL |
| Bilder und PDF | Pillow 13.0.0, pypdf 7.4.2, pypdfium2 5.16.1, ReportLab 5.2.0 | MIT-CMU, BSD-3-Clause, BSD-3-Clause/Apache-2.0 und Hinweise der PDFium-Abhängigkeiten, BSD |
| Konvertierung | [LibreOffice](https://www.libreoffice.org/licenses/) 26.8.3.1, [Tesseract](https://github.com/tesseract-ocr/tesseract) 5.5.0 mit DE/EN, Liberation, Carlito, DejaVu | MPL-2.0 mit weiteren Komponenten, Apache-2.0, Schriftlizenzen gemäß Debian-Paketen |
| Audio- und Einzelbildextraktion | [FFmpeg](https://ffmpeg.org/legal.html) 7.1.6 aus Debian trixie | GPL-2.0-or-later bei aktivierten GPL-Komponenten. Hinweise im Image unter `/usr/share/doc/ffmpeg/copyright`. |
| Lokale Sprache | [Vosk](https://github.com/alphacep/vosk-api) 0.3.45 und [kleine Modelle DE/EN-US](https://alphacephei.com/vosk/models) 0.15, [eSpeak NG](https://github.com/espeak-ng/espeak-ng) aus Debian | Apache-2.0 für Vosk und die beiden Modelle, GPL-3.0-or-later für eSpeak NG |
| Code | [Wasmtime 52.0.1](https://github.com/bytecodealliance/wasmtime/blob/v52.0.1/LICENSE), CPython WASI 3.15.3, [QuickJS NG 0.19.0](https://github.com/quickjs-ng/quickjs/blob/v0.19.0/LICENSE) | Apache-2.0 mit LLVM-Ausnahme, PSF, MIT |
| HTTPS | [Nginx](https://nginx.org/LICENSE) 1.30.9 | BSD-2-Clause mit weiteren Paketlizenzen |
| Web-Build | Node.js 24, uv 0.13.5, Vite 8.4.6, TypeScript 7.1.2, Vite-React 6.4.0 | MIT und zusätzliche Hinweise, MIT oder Apache-2.0, MIT, Apache-2.0, MIT |
| Oberfläche | React und React DOM 19.3.1, Radix Dialog 1.3.8, Dropdown Menu 2.3.3 und Popover 1.5.1, TanStack Query 5.109.0 und Virtual 3.15.5, i18next 27.2.17 und react-i18next 18.0.5 | MIT |
| Darstellung | react-markdown 10.1.0, remark-gfm 4.0.1, remark-math 6.0.0, rehype-highlight 7.0.2, rehype-katex 7.0.1, KaTeX 0.19.4, highlight.js 11.13.0, lucide-react 1.96.0 | MIT, highlight.js BSD-3-Clause, Lucide ISC und Hinweise übernommener Icons |
| HTML-Bereinigung | DOMPurify 3.5.2 | MPL-2.0 oder Apache-2.0 |
| Schriftpakete | Inter 6.0.1, Manrope 6.0.0, Source Sans 3 und IBM Plex Mono 6.0.1 über Fontsource | OFL-1.1 |
| Entwicklungstests | pytest, Ruff, Vitest 5.1.2, Playwright 1.66.1, axe-core/Playwright 4.14.1 | dreimal MIT, Apache-2.0, MPL-2.0 |

## Beispiel für einen privaten Unraid-Server

Für die versionierte Installation mit zwei DockerMan-Vorlagen und einer Einfügezeile siehe [Unraid-Installation](UNRAID.md). Die folgenden Schritte beschreiben die Variante mit Compose.

1. Docker-Unterstützung auf dem Server lokal einrichten. Eine Compose-fähige Umgebung mit BuildKit verwenden. Ohne Compose auf dem NAS können Images auf einem passenden Linux-Buildhost gebaut, als geprüfte Archive übertragen und mit `docker image load` lokal bereitgestellt werden. Bei manueller Verwaltung dieselben Dienste, Netzgrenzen, UID/GID und Volumes abbilden. Die [Docker-Dokumentation von Unraid](https://docs.unraid.net/unraid-os/using-unraid-to/run-docker-containers/overview/) beschreibt die Hostverwaltung.
2. Projekt und `.env` in einem privaten lokalen Verzeichnis ablegen. Einen festen Poolpfad wie `/mnt/cache/appdata/chatbob/data` nur verwenden, falls der Pool tatsächlich `cache` heißt. Aktive SQLite-Dateien von automatischen Verschiebungen und Netzwerkfreigaben ausnehmen. Rechte für UID/GID 10001 vergeben. Für Archive ein getrenntes Ziel und zusätzlich ein externes Medium vorsehen.
3. In `.env` die geprüften Pfade für `CHATBOB_STORAGE` und `CHATBOB_ARCHIVES`, den Origin, das Präfix und den HTTPS-Modus hinterlegen. App-Port lokal lassen. Für den enthaltenen Proxy eine zulässige LAN-Adresse und einen freien TLS-Port wählen. Keine Portweiterleitung aus dem Internet konfigurieren.
4. Compose-Dateien mit `config --quiet` prüfen, im privaten Projekt starten und den Einrichtungscode lokal auslesen. Die Erreichbarkeit von einem autorisierten Endgerät prüfen. Die App braucht weder den Docker-Socket noch Zugriff auf andere Shares, Hostnetz oder privilegierte Containerrechte.
5. Vor produktiven Nutzdaten die Wiederherstellung auf separaten Testpfaden durchspielen. Diese Anleitung wurde auf Docker Desktop überprüft. Es erfolgte keine Installation auf Unraid.

## Reproduzierbare Probe und Messung

Im [Betriebsprüfbericht](OPERATIONS-TESTS.md) stehen der aktuelle Teststand, die Schritte für T27 und die Grenzen der Messungen.

Die kleinen Tests verwenden temporäre SQLite-Verzeichnisse. Die zweite Probe braucht einen lokalen Linux-Docker-Daemon mit cgroup v2, Compose, BuildKit, Node.js, die npm-Abhängigkeiten und den zu Playwright passenden Chromium-Browser. Bei Bedarf vorher `npm ci` und `npx playwright install chromium` ausführen. `uv run` verwendet die Projekt-Lockdatei.

```sh
uv run --frozen pytest -q tests/test_ops_restore.py
uv run --frozen pytest -q tests/test_ops_monitor.py tests/test_accounts_admin.py
uv run --frozen python -m tests.ops_smoke
uv run --frozen python -m tests.ops_smoke --with-code
```

Die zweite Probe verwendet zufällige lokale Ports, ein eigenes zufälliges Compose-Projekt, leere Test-Volumes, ein nur für diesen Test akzeptiertes Zertifikat und einen synthetischen Dienst im internen Testnetz. Sie startet und entfernt ausschließlich diesen Stack und seine eigenen Daten. `--report neuer-pfad.json` schreibt optional ein neues Protokoll ohne Nutzdaten. Der Build benötigt Netz für Abhängigkeiten. Chat, Sprache und Dokumente in dieser Probe verwenden keinen externen KI-Dienst.

[Messprotokoll](ops-proof.json) vom 28.12.2026 um 20:14 UTC. Der Docker-Engine standen 12 CPUs und 31,1 GiB RAM zur Verfügung. Start bis zu gesunden Diensten 17,25 Sekunden. Der Build mit vorhandenen Zwischenschichten dauerte 7,39 Sekunden. Die Messung erfasst über cgroup v2 den gesamten jeweiligen Container einschließlich Cache und Prüfprogrammen. CPU-Sekunden sind kumulierte Rechenzeit vom Start bis vor dem ersten Stopp des jeweiligen Dienstes.

| Dienst | Image laut Docker | RAM nach Start | RAM-Spitze | CPU-Sekunden | Compose-Limit |
|---|---:|---:|---:|---:|---|
| App | 388,5 MiB | 90,8 MiB | 176,1 MiB | 6,79 | 3 CPUs, 2 GiB |
| Office | 887,6 MiB | 17,5 MiB | 57,9 MiB | 1,73 | 2 CPUs, 1,5 GiB |
| TLS-Proxy | separat | 9,2 MiB | 10,8 MiB | 0,57 | 1 CPU, 192 MiB |

Der Versuch prüfte sichere Browserumgebung und Mikrofon-API in Chromium 161 über HTTPS unter `/chatbob/`, Secure-Cookie, abgelehnte fremde Herkunft, 32.044 Byte synthetisches WAV für STT/TTS, 17.600.044 Byte Dateitransfer mit identischem Rückdownload, 413 bei Übergröße, echte XLSX-PDF-Konvertierung und OCR des synthetischen Belegs. Bei angehaltenem Office kamen 131.072 Zeichen in 16 SSE-Ereignissen an. Erster Text nach 0,094 s, Abschluss nach 1,594 s. Ein absichtlich stiller Testdienst löste nach 1,125 s den konfigurierten Timeout aus. Kein echtes Mikrofon, kein Modellserver und keine GPU waren Teil dieser Messung.

Die verschlüsselte Sicherung umfasste 18.010.166 Byte. Archiv, Schlüsselkopie, Rechtekopie und Prüfungen dauerten zusammen 12,891 s. Die Wiederherstellung in einen neuen Slot dauerte 2,531 s. Nach dem Neustart waren Datenbank, Fremdschlüssel und Tresor gültig, die alte Sitzung abgewiesen und die gespeicherte XLSX-Datei bytegleich. Die Datenbank inklusive Begleitdateien umfasste danach 18.042.880 Byte. Die zusätzliche T27-Probe prüft mehrere Benutzer, ein Modell, Gruppen, zwei Dateiversionen, Widerrufe, gelöschte Inhalte, Gedächtnis, Termine und das Ausbleiben einer doppelten Benachrichtigung.

Diese Einzelmessung ist keine Mindestanforderung und kein Lasttest. Modellserver, optionale Spracherkennung, Browser und der kurzlebige Wartungsdienst sind in der Ressourcentabelle nicht enthalten. Die Modellgröße, Kontextlänge und Zahl paralleler Nutzer bestimmen den zusätzlichen RAM- und gegebenenfalls GPU-Bedarf des gewählten Inferenzdienstes.

Die [erweiterte Probe mit Code-Dienst](ops-monitor.json) am selben Tag um 21:02 UTC startete mit `--with-code`. Die Dienstprüfungen meldeten 0,55 ms für Office und 0,54 ms für Code. Nach dem Stopp von Office meldete die Prüfung den Ausfall. Das Code-Image belegte laut Docker 302,7 MiB, nach dem Start lag der RAM-Verbrauch bei 17,3 MiB. Bei diesem Bereitschaftstest wurde kein Benutzercode ausgeführt. Eine erfolgreiche Textantwort und der absichtlich ausgelöste Timeout ergaben in der Verwaltung zwei beendete Aufträge, einen Fehler und 50 % Fehlerquote. Der Testanbieter lieferte den ersten Text nach 19 ms, einschließlich Vorlauf nach 24 ms. Bei der Messung blieben im Container 1.961.525.248 Byte bis zum RAM-Limit frei. Die Wiederherstellung war nach 2,14 Sekunden abgeschlossen. Die Probe prüfte auch den Betrieb mit UID 10001, den Ausschluss unerwarteter Dateien im App-Image und die anschließende Entfernung der Test-Volumes.

Die beiden vorstehenden Läufe erfolgten vor der Aufnahme von FFmpeg in das Office-Image. Für den aktuellen Platzbedarf und die zusammenhängende Probe von WebSockets, Audio-/Video-Extraktion und Offline-Wiederherstellung gelten die [Messwerte des erweiterten Betriebsprüfberichts](OPERATIONS-TESTS.md) vom 28.12.2026 um 21:22 UTC. Das Office-Image belegt dort 1.418,9 MiB.
