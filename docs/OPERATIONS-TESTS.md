# Prüfbericht für Administration und Betrieb

Stand 28. Dezember 2026, UTC. Alle Instanzen, Namen, Texte, Dateien, Adressen und Zugangsdaten dieser Prüfungen wurden für den jeweiligen Test erzeugt. Die Prüfung deckt den Betrieb und die zugehörigen Teile der Abnahme ab. Andere Nutzerabläufe und Tests mit echten KI-Diensten sind gesondert zu bewerten.

| Prüfung | Beobachtung |
|---|---|
| Server und Vorlagen | 52 Tests in 71,64 s bestanden, darunter 14 Prüfungen zu Wartung und Wiederherstellung. |
| Weboberfläche | Produktionsbuild erfolgreich. In Chromium 161.0.8219.4 funktionierten TLS, Pfadpräfix, Einladungsfeld, SSO, Kontenverwaltung, Abmeldung, öffentliche Textlinks, Einstellungssuche, Verbrauch und Sicherungsstatus. |
| Unraid-Installer | Zwei Vorlagenprüfungen im obigen Satz enthalten. Zusätzlich 21 Szenarien in einem netzlosen Linux-Container mit simulierten Docker-, curl- und IP-Befehlen bestanden. Kein Zugriff auf einen Unraid-Host. |
| Konfiguration | Compose-Konfiguration mit `.env.example` und Profilen `code` sowie `maintenance` gültig. Ruff prüfte die 17 zugehörigen Python-Module und Testdateien ohne Befund. |

## Ergänzung vom 29. Dezember 2026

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

