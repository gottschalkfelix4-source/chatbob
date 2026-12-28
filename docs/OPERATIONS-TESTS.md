# Prüfbericht für Administration und Betrieb

Stand 28. Dezember 2026, UTC. Alle Instanzen, Namen, Texte, Dateien, Adressen und Zugangsdaten dieser Prüfungen wurden für den jeweiligen Test erzeugt. Die Prüfung deckt den Betrieb und die zugehörigen Teile der Abnahme ab. Andere Nutzerabläufe und Tests mit echten KI-Diensten sind gesondert zu bewerten.

| Prüfung | Beobachtung |
|---|---|
| Server und Vorlagen | 52 Tests in 71,64 s bestanden, darunter 14 Prüfungen zu Wartung und Wiederherstellung. |
| Weboberfläche | Produktionsbuild erfolgreich. In Chromium 161.0.8219.4 funktionierten TLS, Pfadpräfix, Einladungsfeld, SSO, Kontenverwaltung, Abmeldung, öffentliche Textlinks, Einstellungssuche, Verbrauch und Sicherungsstatus. |
| Unraid-Installer | Zwei Vorlagenprüfungen im obigen Satz enthalten. Zusätzlich 21 Szenarien in einem netzlosen Linux-Container mit simulierten Docker-, curl- und IP-Befehlen bestanden. Kein Zugriff auf einen Unraid-Host. |
| Konfiguration | Compose-Konfiguration mit `.env.example` und Profilen `code` sowie `maintenance` gültig. Ruff prüfte die 17 zugehörigen Python-Module und Testdateien ohne Befund. |

## Erneut prüfen

Im Projektstamm nach Installation der Voraussetzungen aus der [Betriebsanleitung](OPERATIONS.md) ausführen. Docker und ein passendes Playwright-Chromium müssen lokal bereitstehen. Für den Build und die Beschaffung fehlender Abhängigkeiten ist Internetzugriff erforderlich. Die Tests benötigen keinen externen Modellserver.

```sh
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

