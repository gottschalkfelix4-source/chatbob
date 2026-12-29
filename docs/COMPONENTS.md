# Komponenten, Lizenzen und Betriebsgrenzen

Stand 29. Dezember 2026. Die [Betriebsanleitung](OPERATIONS.md) beschreibt Start, Konfiguration, Wartung und Rückfall. Die [Datenmatrix](DATA.md) nennt Speicherorte, Empfänger und Löschfristen im Detail. Diese Seite hilft bei der Auswahl der tatsächlich benötigten Dienste.

## Welche Komponenten brauche ich?

Für einen gewöhnlichen Chat genügen der Webdienst, ein lokaler Datenpfad, ein Browser und ein freigegebenes Modell mit passendem Protokoll. Das Modell darf auf einem anderen Rechner laufen. Verwaltung, Dateispeicher und lokale Bearbeitung sind auch ohne KI-Zugang erreichbar. Browser und Modellserver brauchen keine direkte Verbindung zueinander.

| Baustein und geprüfter Stand | Netz und dauerhafte Daten | Verhalten bei Ausfall |
|---|---|---|
| Webdienst mit CPython 3.12 und SQLite. [Unterstütztes Python](../pyproject.toml) ab 3.12 bis unter 3.14. SQLite 3.46.1 im Schema-Test unter Linux, 3.53.1 unter Windows | Ein Uvicorn-Prozess. HTTP intern auf 8177 und in Compose nur an Host-Loopback gebunden. SQLite mit WAL, Tresorschlüssel und anfänglicher Einrichtungscode im lokalen Datenpfad. | Ohne Schreibrechte, ausreichend freien Platz oder passenden Tresorschlüssel die Ursache klären und vor Schreibversuchen eine konsistente Kopie sichern. |
| Browser mit JavaScript, Streams, IndexedDB und nach Bedarf WebSocket, Mikrofon und Web Audio | Oberfläche, Schriften und API vom eigenen Ursprung. Browserdaten können lokale Entwürfe und Geräteeinstellungen enthalten. | Ohne JavaScript kein Arbeitsbereich. Bei gesperrtem Mikrofon bleibt die Texteingabe. Sichtbare Exporte müssen auf dem Gerät separat verwaltet werden. |
| Modellserver mit einem der [fünf Protokollprofile](PROVIDER-CHECKS.md) | Vom Server aus nur zu konfigurierten Zielen. Externer HTTPS-Dienst mit Schlüssel oder ausdrücklich zugelassenes internes Ziel. Verbindungen, Freigaben und Nachweise liegen in der Instanz. Speicherung beim Modellanbieter ist betreiberabhängig. | Keine neue KI-Antwort für dieses Ziel. Bestehende Unterhaltungen bleiben einsehbar. Eine fehlende Modellliste kann durch die manuelle Modell-ID umgangen werden, wenn die Chatroute nutzbar ist. |
| Native Dokumente im Webdienst, zusätzliche [Office-Brücke](../deploy/office.Dockerfile) mit LibreOffice 26.8.3.1, Tesseract 5.5.0 DE/EN, FFmpeg 7.1.6 im dokumentierten Probelauf | Nur Unix-Socket `/bridge/office.sock` im gemeinsamen Volume. Der Worker hat kein Netzwerk, temporäre Daten liegen im RAM. Dateiversionen liegen in der Webdatenbank. | Direkte Dateibearbeitung bleibt möglich. Konvertierung, örtliche OCR sowie Tonspur- und Einzelbildextraktion benötigen die Brücke. |
| [Geschützte PDF-Kurzansicht](INTAKE.md#passwortgeschützte-pdfs) mit PDFium im Webdienst | Kurzlebiger Unterprozess der App. Die Datei und das bekannte Passwort werden pro Freigabe über HTTPS übermittelt. Kein Eintrag im Dateispeicher. | Bis zu zwei Aufträge gleichzeitig. Bei Fehler oder Zeitüberschreitung bleibt die Ansicht geschlossen. Die Speichergrenze der Web-App gilt auch für ihre Unterprozesse. |
| Lokaler [Sprachdienst](VOICE.md) mit Vosk 0.3.45, kleinen DE/EN-US-Modellen 0.15 und eSpeak NG aus Debian trixie | Eigenes internes Compose-Netz mit `http://voice:8189/v1`. Modelle im Image. Keine dauerhafte Aufnahmeablage des Workers. Der gespeicherte Chat kann Transkripte enthalten. | Ohne den Dienst entfallen die ihm zugewiesenen Sprachfunktionen. Keine automatische Umschaltung auf einen fremden Anbieter. |
| [Dateisuche](KNOWLEDGE.md) und Index | Lokale Extraktion und SQLite. Optionale Embeddings und Sortierung über freigegebene Ziele. Suchindizes sind getrennt von den Originalen löschbar. | Lokale Extraktion benötigt kein Embedding-Modell. Bei Ausfall des ausgewählten semantischen Dienstes das konfigurierte Verfahren und die Freigabe prüfen. |
| Optionale [Code-Ausführung](CODE.md) mit Wasmtime 52.0.1, CPython WASI 3.15.3 und QuickJS NG 0.19.0 | Unix-Socket `/code-bridge/runner.sock`. Kein Netzwerk, keine produktiven Datenvolumes. Vom Nutzer bestätigte Ergebnisse können im Chat gespeichert werden. | Ausführung fällt aus. Chat und Dateizugriff bleiben möglich. |
| [OIDC](SSO.md), Werkzeuge, Suche, Medien, Zustellung und Echtzeitsprache | Nur aktivierte Funktionen. Endpunkte, Projekt- und Kontorechte getrennt prüfen. Automatische Websuche kann öffentliche Suchseiten aufrufen. E-Mail und Push können verifizierte Zielkanäle erreichen. | Bei Ausfall zuerst genau den betroffenen Dienst und den Auftrag prüfen. Externe Wirkungen vor dem Wiederholen ausschließen. Lokale Passwortanmeldung bleibt möglich. |
| HTTPS-Proxy Nginx 1.30.9 im mitgelieferten Profil und Wartungsdienst aus dem Web-Image | Proxy verarbeitet Browserdaten und braucht das lokale TLS-Zertifikat samt privatem Schlüssel. Der Wartungsdienst erhält die Archive nur bei explizitem Aufruf. | Bei Proxyproblemen öffentliche Adresse, Präfix, WebSocket-Upgrade und Pufferung prüfen. Ein abgeschalteter Wartungsdienst beeinträchtigt den Regelbetrieb nicht. |

**Build und Betrieb.** Der [Web-Build](../Dockerfile) verwendet Node.js 24 und uv 0.13.5. Zum Betrieb fertiger Images sind diese Build-Werkzeuge auf dem Host entbehrlich. Der getestete Host verwendete Engine 29.8.0 und Compose 5.5.1 mit BuildKit. Für andere Stände muss insbesondere `docker compose up --wait` verfügbar sein. Paketquellen und Build-Netz stehen im [Betriebshandbuch](OPERATIONS.md). Die [Sprachabhängigkeiten](../deploy/voice/requirements.txt) sind separat mit Paketprüfsummen gebunden. Ein Build mit neueren Debian-Paketen kann andere Versionsstände ergeben.

**Messwerte.** In der [isolierten Proxyprobe](PROXY-CHECKS.md) beanspruchte die Webanwendung 6,665 CPU-Sekunden, 250,2 MiB RAM-Spitze und ein Image mit 390,0 MiB. Der Code-Worker erreichte 0,722 CPU-Sekunden und 102,1 MiB RAM-Spitze bei einem Image mit 302,7 MiB. In der separaten [Office-Probe](ops-proof.json) waren es 1,73 CPU-Sekunden, 57,9 MiB und 887,6 MiB. Das [Sprachprofil](../deploy/voice/compose.yaml) begrenzt den Dienst auf 2 CPUs und 1.500 MiB. Das ist eine Obergrenze. Die [Sprachtests](VOICE-CHECKS.md) messen Latenzen. Ein GPU-Modell lief in diesen Prüfungen nicht. Modellgewichte, Kontextfenster, GPU-Speicher und parallele Inferenz sind am jeweiligen Modellserver gesondert zu messen. Für Speicherplanung zusätzlich Chatverläufe, alle Dateiversionen, WAL, Indizes und getrennte Backups einrechnen.

## Kapazität vor einem Update

Die folgenden Werte sind die gesetzten Obergrenzen der mitgelieferten Linux-Container. Sie beschreiben weder einen Mindestbedarf noch eine Leistungsgarantie. Die Web-App nutzt die CPU. Die [lokale Messung](OPERATIONS-TESTS.md#ressourcen-des-webprozesses) trennt ihre Last von der des Modellservers. Die vorgefertigten Unraid-Images sind für Linux auf AMD64 vorgesehen. Für die eigene Umgebung die Architektur der gewählten Images vor dem Wechsel prüfen.

| Dienst | CPU-Kerne | RAM | Temporärer Speicher in `/tmp` | Zusätzlicher Platz und Zugriff |
|---|---:|---:|---:|---|
| [App](../compose.yaml) einschließlich Dateiverarbeitung und Indexierung | 3 | 2 GiB | 384 MiB | Schreibbarer lokaler Datenpfad, Zugriff auf eingerichtete Ziele und freigegebene lokale Socket-Verzeichnisse |
| Office mit OCR und Medienanalyse | 2 | 1.536 MiB | 512 MiB | Nur gemeinsames Socket-Verzeichnis, kein Netzwerk |
| [Sprache](../deploy/voice/compose.yaml) | 2 | 1.500 MiB | 64 MiB | Modellgewichte im Image, internes Sprachnetz |
| Isolierte Code-Ausführung | 1 | 384 MiB | 16 MiB | Nur eigenes Socket-Verzeichnis, kein Netzwerk |
| [TLS-Proxy](../deploy/proxy.yaml) | 1 | 192 MiB | 96 MiB | Zertifikat und privater Schlüssel schreibgeschützt, Zugang zur App |
| Wartung bei Bedarf | Keine eigene CPU-Grenze | 1 GiB | 128 MiB | Daten- und Archivpfad, kein Netzwerk |

Der temporäre Speicher ist ein RAM-Dateisystem. Seine Nutzung belastet das jeweilige Containerlimit. Nur die beiden Standarddienste App und Office haben zusammen RAM-Obergrenzen von 3,5 GiB. Für Betriebssystem, Docker, aktive Zusatzdienste und den eigentlichen Modellserver weitere Kapazität einplanen. Einstellungen in einer bestehenden Installation können von den Vorgaben abweichen. Bei eigener Hardware die Last mit repräsentativen Dateigrößen, Antwortlängen und gleichzeitigen Nutzern messen.

Beim Upgrade von 0.6.1 auf 0.7.0 den vorhandenen Datenpfad, das Archivziel und den Image-Speicher einzeln prüfen. Liegen sie auf demselben Datenträger, zählen sie gegen denselben freien Platz. Für den Rückweg die alten Images und den bestätigten Sicherungssatz behalten. Die Wiederherstellungsprobe braucht neben dem laufenden Bestand Platz für das entschlüsselte Inhaltsarchiv, eine Rechtekopie sowie temporäre SQLite-Dateien. Die [Wartungsbefehle](../server/maintenance.py) arbeiten im geschützten Arbeitsbereich unter `/data` bzw. im übergeordneten Zielverzeichnis. Eine Sicherung mit Dateiversionen kann fast so groß sein wie der gesamte Datenbestand. Ein erfolgreicher [Probelauf](OPERATIONS.md#einen-prüfbaren-satz-anlegen) mit den tatsächlichen Archiven bestätigt den verfügbaren Platz zum Testzeitpunkt.

## Lizenzangaben und genaue Paketstände

Die Tabellen umfassen die direkten Einträge aus [Python-Projekt](../pyproject.toml) und [Web-Projekt](../package.json), einschließlich Entwicklungswerkzeugen. Versionen stammen aus [uv.lock](../uv.lock) und [package-lock.json](../package-lock.json). Lizenzangaben stammen aus lokalen Paketmetadaten und den Angaben der npm-Sperrdatei. Bei einer Weitergabe die mitgelieferten Lizenztexte und Hinweise einschließlich Unterabhängigkeiten, Schriftarten und Betriebssystempaketen berücksichtigen. Diese Übersicht erteilt keine eigene Lizenz für Chatbob, externe Modelle oder Drittinhalte.

Die Tabellen ordnen die Pakete ihrer Deklaration zu. Manche davon werden auch indirekt verwendet. FastAPI bringt unter anderem Pydantic 2.14.4 (MIT) für Datenschemata und Starlette 1.11.2 (BSD-3-Clause) für den Webserver mit. Uvicorn kann die zusätzlich als Entwicklungsabhängigkeit aufgeführte WebSocket-Bibliothek verwenden. Die Web-App nutzt für die reguläre Netzkommunikation aiohttp. Der Wartungsdienst verschlüsselt Sicherungen mit cryptography. Die [Lizenzangaben für Images, Konverter, Schriftpakete und Laufzeiten](OPERATIONS.md#komponenten-und-lizenzen) ergänzen die Paketlisten.

### Serverpakete

| Paket | Version | Lizenzangabe | Aufgabe |
|---|---|---|---|
| `fastapi` | `0.170.1` | MIT | Routen, Zugriff und Antworten der Web-API |
| `uvicorn` | `0.58.0` | BSD-3-Clause | ASGI-Server für HTTP, SSE und WebSocket |
| `python-multipart` | `0.0.37` | Apache-2.0 | Datei- und Formularübertragung |
| `aiohttp` | `3.14.5` | Apache-2.0 AND MIT | Ausgehende HTTP- und WebSocket-Verbindungen |
| `cryptography` | `51.0.1` | Apache-2.0 OR BSD-3-Clause | Versiegelung von Zugangsdaten und TLS-Hilfen |
| `argon2-cffi` | `25.1.0` | MIT | Passwort-Hashes |
| `pyotp` | `2.12.5` | MIT | Zeitbasierte Einmalcodes |
| `openpyxl` | `3.1.5` | MIT | XLSX lesen und schreiben |
| `python-docx` | `1.2.0` | MIT | DOCX lesen und schreiben |
| `python-pptx` | `1.0.2` | MIT | PPTX lesen und schreiben |
| `pillow` | `13.0.0` | MIT-CMU | Bildprüfung und Vorschaubilder |
| `pypdfium2` | `5.16.1` | BSD-3-Clause, Apache-2.0 und PDFium-Hinweise | PDF-Seiten lokal rendern |
| `pypdf` | `7.4.2` | BSD-3-Clause | PDF-Inhalte lesen |
| `reportlab` | `5.2.0` | BSD laut Pakettext | PDF-Dateien erzeugen |
| `defusedxml` | `0.7.1` | PSFL | Sichere XML-Verarbeitung für unterstützende Bibliotheken |
| `lxml` | `6.2.1` | BSD-3-Clause | XML in Office-Dateien bearbeiten |
| `python-dateutil` | `4.0.0` | BSD-3-Clause | Datums- und Terminregeln |
| `tzdata` | `2026.6` | Apache-2.0 | Lokale Zeitzonen und Sommerzeit |
| `beautifulsoup4` | `4.15.0` | MIT | HTML-Inhalte extrahieren |
| `jsonschema` | `4.26.0` | MIT | Werkzeugparameter prüfen |
| `pyjwt` | `2.15.1` | MIT | OIDC-Signaturen und Token prüfen |
| `pyzipper` | `0.4.0` | MIT | ZIP-Paket, aktuell kein direkter Import im Server |
| `qrcode` | `8.3.1` | BSD-3-Clause | QR-Code-Unterstützung, aktuell kein direkter Import im Server |
| `httpx` | `0.29.0` | BSD-3-Clause | HTTP-Client der lokalen Betriebs- und Lasttests |
| `http-ece` | `1.2.3` | MIT | Verschlüsselte Browser-Benachrichtigungen |

### Python-Prüfwerkzeuge und Testclients

| Paket | Version | Lizenzangabe | Aufgabe |
|---|---|---|---|
| `pytest` | `9.2.0` | MIT | Python-Tests |
| `pytest-asyncio` | `1.5.0` | Apache-2.0 | Asynchrone Python-Tests |
| `ruff` | `0.17.8` | MIT | Python-Formatierung und statische Prüfung |
| `psutil` | `7.2.2` | BSD-3-Clause | Optionale Prozessmessung ohne Linux-Prozessdateisystem |
| `pip-audit` | `2.10.1` | Apache laut Paketklassifikation | Optionale Schwachstellenprüfung für Python-Pakete |
| `websockets` | `17.4` | BSD-3-Clause | WebSocket-Kommunikation und Tests |
| `httpx2` | `2.18.4` | BSD-3-Clause AND MIT | HTTP-Client der Testumgebung |

### Browserpakete

| Paket | Version | Lizenzangabe | Aufgabe |
|---|---|---|---|
| `@fontsource-variable/inter` | `6.0.1` | OFL-1.1 | Oberflächenschrift |
| `@fontsource-variable/manrope` | `6.0.0` | OFL-1.1 | Weitere Schrift, derzeit kein direkter UI-Import |
| `@fontsource-variable/source-sans-3` | `6.0.1` | OFL-1.1 | Weitere Schrift, derzeit kein direkter UI-Import |
| `@fontsource/ibm-plex-mono` | `6.0.1` | OFL-1.1 | Code und Daten |
| `@radix-ui/react-dialog` | `1.3.8` | MIT | Dialogfenster |
| `@radix-ui/react-dropdown-menu` | `2.3.3` | MIT | Aktionsmenüs |
| `@radix-ui/react-popover` | `1.5.1` | MIT | Überlagerte Bedienfelder |
| `@tanstack/react-query` | `5.109.0` | MIT | Serverdaten und anmeldegebundener Cache |
| `@tanstack/react-virtual` | `3.15.5` | MIT | Listenvirtualisierung, derzeit kein direkter UI-Import |
| `dompurify` | `3.5.2` | (MPL-2.0 OR Apache-2.0) | HTML bereinigen |
| `highlight.js` | `11.13.0` | BSD-3-Clause | Syntaxhervorhebung |
| `i18next` | `27.2.17` | MIT | Sprachverwaltung, derzeit kein direkter UI-Import |
| `katex` | `0.19.4` | MIT | Formeln darstellen |
| `lucide-react` | `1.96.0` | ISC | Symbole |
| `react` | `19.3.1` | MIT | Bedienoberfläche |
| `react-dom` | `19.3.1` | MIT | Browserdarstellung |
| `react-i18next` | `18.0.5` | MIT | React-Sprachintegration, derzeit kein direkter UI-Import |
| `react-markdown` | `10.1.0` | MIT | Markdown rendern |
| `rehype-highlight` | `7.0.2` | MIT | Codeblöcke in Antworten |
| `rehype-katex` | `7.0.1` | MIT | Formeln aus Markdown |
| `remark-gfm` | `4.0.1` | MIT | Tabellen und weitere Markdown-Syntax |
| `remark-math` | `6.0.0` | MIT | Mathematische Ausdrücke einlesen |

### Web-Build und Browserprüfungen

| Paket | Version | Lizenzangabe | Aufgabe |
|---|---|---|---|
| `@axe-core/playwright` | `4.14.1` | MPL-2.0 | Automatische Barrierefreiheitsprüfung |
| `@playwright/test` | `1.66.1` | Apache-2.0 | Browser- und Bedienabläufe |
| `@types/node` | `26.6.12` | MIT | Typen für Node.js |
| `@types/react` | `19.3.4` | MIT | Typen für React |
| `@types/react-dom` | `19.3.0` | MIT | Typen für Browserdarstellung |
| `@vitejs/plugin-react` | `6.4.0` | MIT | React-Integration beim Build |
| `prettier` | `3.10.3` | MIT | Formatierung von Webdateien |
| `typescript` | `7.1.2` | Apache-2.0 | Statische Typprüfung |
| `vite` | `8.4.6` | MIT | Browser-Build und lokaler Entwicklungsserver |
| `vitest` | `5.1.2` | MIT | Web-Einheitstests |

## Nachprüfung ohne Anbieterzugriff

Der [Abgleich](../tests/test_ops_components.py) prüft die Vollständigkeit der direkten Laufzeit- und Entwicklungsabhängigkeiten und die Versionsstände in beiden Sperrdateien. Er kontrolliert die npm-Lizenzfelder und erwartet dokumentierte Lizenzangaben für Python. Ein weiterer Test gleicht alle 36 Tabellen aus `schema.sql` und `task_events.py` mit der [Datenmatrix](DATA.md#daten--und-zustandsmatrix) ab. Die Prüfung kontrolliert lokale Dateiverweise und die verlinkten Abschnitte der Betriebsdokumentation. Sie lädt keine Pakete nach und ersetzt keine rechtliche Prüfung der Lizenztexte.

```sh
uv run --offline --frozen pytest -q tests/test_ops_components.py
```
