# Chatbob · Abnahmebericht

## 0.9.1 · Browser unter Unraid

Der Starttest von 0.9.0 brach auf Unraid 7.4.1 bereits bei der Verzeichnisliste von `/sys/class/net` ab. Beim Test der Korrektur waren im netzlosen Container das Loopback-Gerät, eine leere Steuerdatei und ein inaktives IPIP-Gerät vorhanden. Der Zugriff auf Internet-Sockets war gesperrt. Mit unverändertem Seccomp-Profil startete Chromium und lieferte ein Seitenbild.

Der [Anmeldetest](../tests/ops_interactive.py) lief auf diesem Host mit einer lokalen HTTPS-Testseite und einer leeren Datenbank. Zwei Konten blieben getrennt, ein weiterer Tab startete ohne Anmeldung. Ablehnen, erneutes Freigeben, Pause, Abmelden, Profilwechsel und Widerruf bestanden. Die [automatischen Tests](../tests/browser_worker.test.mjs) prüfen auch aktive, verknüpfte oder andersartige Geräte sowie zusätzliche Routen und Lesefehler.

## 0.9.0 · Interaktive Anmeldung und Update

### Funktioniert und geprüft

- In einer eigenen Windows-Arbeitskopie bestanden 1.460 Python-Tests. Die zwei separat aktivierten Tests mit OCR und Sprache bestanden ebenfalls. Für die Web-App liefen 746 Tests, TypeScript und der Produktionsbuild. Fünf Node-Tests prüften Prozessstart, Abbruch, neue Anfragen während der Bildaufnahme, Navigation und das Verwerfen gesperrter Anfragen. Alle 13 [lokalen Modellprüfungen](LOKALES-MODELL.md#lokale-modellprüfung-mit-13-fällen) mit Qwen3 4B bestanden. Zwei externe Diensteprüfungen blieben ausgenommen.
- Ein [Anmeldetest](../tests/test_oidc.py) scheiterte beim Bestätigen mit einem zeitbasierten Einmalcode. Die Tests erzeugen und prüfen den Code jetzt im selben kontrollierten Zeitintervall. Ein zusätzlicher Versuch mit dem Code aus dem vorigen Intervall wurde abgewiesen. Die Kontoverknüpfung blieb bis zur Eingabe des gültigen Codes erhalten. Alle 22 gezielten Konto- und Anmeldetests bestanden.
- Eine zufällige Dokument-ID enthielt im GitHub-Lauf die Ziffernfolge `1024` aus einer späteren Dateiversion. Der Test zu [historischen Belegen](../tests/test_knowledge_evidence.py) vergleicht nun die gesamte frühere Antwort, einschließlich der zwei erwarteten Änderungen am Versionsstatus. Ein Durchlauf mit absichtlich gewählten Test-IDs reproduzierte drei Fehlalarme. Nach der Korrektur bestanden alle fünf damit geprüften Fälle.
- Der [Browser-Arbeitsbereich](BROWSER.md) öffnete dieselbe lokale HTTPS-Seite in drei unabhängigen Profilen. Cookies, Anmeldestatus und Website-Speicher blieben getrennt, auch bei zwei Profilen desselben Chatbob-Kontos. Eine abgelehnte Anmeldung konnte neu ausgelöst werden. Ein Widerruf vor dem Senden verhinderte den Abruf. Bei fehlendem Seccomp-Profil verweigerte der Browserdienst den Start.
- Eine abgelaufene Freigabe wurde nach 85 Sekunden ohne ausgehende Anfrage abgewiesen. Beim sofortigen Wiederbelegen des dritten Platzes meldete der Dienst zunächst noch eine volle Belegung. Jetzt wartet er bis zu 1,5 Sekunden, bis Chromium das alte Profil geschlossen hat. Drei Durchläufe des [erweiterten Anmeldetests](../tests/ops_interactive.py) bestätigten den direkten Wechsel. Ein viertes gleichzeitiges Profil blieb gesperrt.
- Der [Test zum Abbruch beim Start](../tests/browser_worker.test.mjs) wies eine vorzeitige Freigabe des Platzes nach. Ein während des Starts abgebrochener Browser schließt jetzt zuerst seinen Prozess, bevor ein anderer die Kapazität nutzen kann. Bei gescheitertem Start bleibt der Platz ebenfalls nutzbar.
- Alle 27 [Oberflächentests](../tests/interactive.spec.ts) bestanden. Chromium, Firefox und WebKit prüften jeweils fünf Fenstergrößen, den Widerruf in einem zweiten Konto und drei gleichzeitig angemeldete Profile. Nach dem Abmelden eines Profils blieben die beiden anderen nutzbar. Neue Profile begannen ohne Anmeldestatus und Website-Speicher. Sechs weitere Fälle mit Touch-Eingaben in Chromium und WebKit prüften den Wechsel ins Querformat während der Eingabe. Die [Aufnahmen](BILDER.md#isolierte-browseranmeldung) zeigen Eingabe, Freigabe und Konto. Die Website selbst lief im isolierten Chromium des Servers.
- Bei der [Screenreader-Prüfung mit Orca und Firefox](ACCESSIBILITY.md#anmeldung-und-browser-mit-orca) fiel ein doppelt benanntes Passwortfeld auf. Nach der Korrektur sprach Orca den Feldnamen einzeln und meldete im Browser die Prüfung von Abruf und Versand. Die Testpasswörter erschienen in keiner erfassten Ansage im Klartext.
- Die [Tastaturprüfung bei verweigertem Chatzugriff](ACCESSIBILITY.md#status-und-fehler) zeigte einen Fokusverlust. Während der erneuten Abfrage wurde kurz das deaktivierte Nachrichtenfeld eingeblendet. Nach der Korrektur blieb die Navigation in acht Durchläufen mit absichtlich verzögerter Antwort erreichbar.
- Bei [Excel-Diagrammen](../tests/test_excel_followup.py) bestimmte anfangs allein die Zeilenzahl die Ausrichtung. Nach der Korrektur blieben die gewünschten Balken oder Säulen in den deutschen und englischen Beispielen erhalten, auch nach dem Anfügen von Zeilen. Für [PowerPoint](../tests/test_office_selection.py) werden Objektbezeichnung und zu ändernder Text getrennt übergeben. Die [Word-Prüfung](../tests/test_office_followup.py) bestätigte, dass eine unveränderte Kopfzeile aus einem gemischten Vorschlag entfällt. Unbekannte, doppelte und nicht ausgewählte Ziele bleiben gesperrt.
- Im [Betriebstest](OPERATIONS-TESTS.md#browser-und-benachrichtigungen) erreichten Bestätigung und Erinnerung das lokale SMTP-Postfach. Der echte Service Worker in Chromium zeigte die lokale Push-Nachricht einmal an und entfernte die Hinweise bei Abmeldung.
- Das [Upgrade von 0.8.1](UPGRADE-CHECKS.md) mit getrenntem Rückweg und Wiederherstellungen bestand. Von den 32 geprüften DockerMan-Fällen betreffen elf den Browser. Auch die optionale Texterkennung mit FFmpeg und Tesseract und der lokale Sprachtest mit Vosk und eSpeak NG liefen erfolgreich.
- Zusätzlich lief auf Docker Desktop ein Wechsel mit den Parametern der [DockerMan-Vorlagen](UNRAID.md#interaktiven-browser-einrichten). Testnamen, lokale Pfade, Port und Neustartrichtlinie waren getrennt. Das angelegte Konto und die Lesefreigabe blieben beim Start des Browserdienstes erhalten. Ein Neustart des Browsers verwarf die wartende Sitzung. Nach dem Entfernen der zusätzlichen Verbindung funktionierten Konto und Office weiter.

### Implementiert, Praxistest offen

TLS, Anmeldung und Formularübermittlung wurden mit Testkonten und einer lokalen Gegenstelle geprüft. Welcher Anmeldeablauf auf einer konkreten externen Seite funktioniert, hängt unter anderem von Weiterleitungen, geladenen Ressourcen und zusätzlichen Anmeldediensten ab. Die Prüfung deckt keine echte Unraid-Installation, fremden Postfächer, Push-Netze, physischen Mikrofone, Lautsprecher, Mobilgeräte oder die vollständige Bedienung aller Ansichten mit einem Screenreader ab. Hinweise zu den Tests der allgemeinen Funktionen stehen im vorangegangenen Prüfstand unten.

### Noch offen

Es gelten die [Grenzen des Browserdienstes](BROWSER.md#welche-daten-verlassen-den-server) und der [offene Pillow-Befund](../SECURITY.md). Die Prüfung des Arbeitsbereichs schließt die Inhalte fremder Websites nicht ein.

### So starte ich die Anwendung

Für ein Update zuerst den [Unraid-Ablauf](UNRAID.md#update-auf-091) lesen, dann [den optionalen Browser einrichten](UNRAID.md#interaktiven-browser-einrichten). Lokal ist der Dienst über [Docker Compose oder die getrennte Windows-Vorschau](BROWSER.md#einrichtung-mit-docker-compose) verfügbar.

## Vorangegangener Arbeitsstand nach 0.8.1 · 30. Dezember 2026

Das **[Protokoll zu T01 bis T28](acceptance-1230/TESTS.md)** enthält je Fall Ausgangslage, Aktion, Soll, Ergebnis und Verweise zum zugehörigen Test. Die Prüfungen liefen mit synthetischen Konten, Dateien und Audiosignalen. Die folgenden Zahlen gehören zu diesem Arbeitsstand. Weiter unten stehen die historischen Ergebnisse für veröffentlichte Versionen.

### Funktioniert und geprüft

- Im [Arbeitstag mit Excel](WORKDAY.md) liefen die Aufträge mit einem lokalen Textmodell. Qwen3 4B schlug nur die Änderung in C3 von 150 auf 165 € vor. Vier Einheiten kosten zusammen 60 € mehr. Nach dem Ändern der Menge auf fünf stieg die Summe von ursprünglich 3.300 € über 3.360 € auf 3.525 €. Die [Erinnerungsvorschau](screens/selection/model-deadline-1440.png) zeigte die heruntergeladene Fassung v3 für den nächsten Werktag. Auch die [kurze Rückfrage, beide Downloads in LibreOffice und die Freigabe an ein zweites Konto](WORKDAY.md#die-kurze-frage-und-ein-zweites-konto) liefen mit Qwen3 und Whisper. Die Aufgabe wurde in der Testinstanz gespeichert. Die einmalige Zustellung prüfte ein gesonderter Test mit kontrollierter Uhrzeit.
- Bei der [Prüfung der Exporte](DOCUMENT-CHECKS.md#unabhängige-prüfung-der-exporte-am-30-dezember-2026) öffneten Excel, Word und PowerPoint 16.0 zusammen sieben Prüfdateien über die Windows-Automatisierung. Excel berechnete die Summen und aktualisierte die Schwellenregel. In Word blieb die Gestaltung auf das markierte Wort und in PowerPoint auf das gewählte Objekt beschränkt. LibreOffice öffnete zwölf exportierte Dokumente im isolierten Container.
- Die [lokalen Sprachdienste](VOICE-CHECKS.md) liefen mit eSpeak NG, Vosk und optional Whisper für Deutsch und Englisch. Bei der Teststimme Hedda erreichten beide deutschen Aufträge das lokale Textmodell mit beiden Erkennern ohne Textkorrektur. Bei eSpeak NG über Vosk waren dagegen zwei Korrekturen nötig. Vor der Bestätigung pausierte die Aufnahme. Ein wegen eines Erkennungsfehlers zu breiter Änderungsauftrag löste die [Prüfung des Ziels](screens/selection/voice-unbound.png) auch bei ausgeschalteter allgemeiner Textprüfung aus. Die Dateiänderung erforderte eine gesonderte Bestätigung.
- Die Frage zum „aktuellen Stand der Datei“ führte zuvor zu einer unnötigen Reservierung für Webquellen. Die Schätzung erreichte 10.082 Tokens bei einem Limit von 8.192. Jetzt beantwortete das Modell die [Rückfrage zu v3](screens/selection/model-v3-1440.png) anhand der Tabelle. Eine ausdrücklich gewünschte [Websuche mit angehängter Datei](RESEARCH.md) zeigt vor der Freigabe den Suchtext und die Empfänger.
- Die [Betriebstests](OPERATIONS-TESTS.md) umfassten getrennte Datenvolumes, Einrichtung unter URL-Präfix, API, HTTPS, WebSocket, Office-Ausfall, OCR, PDF-Export, verschlüsselte Sicherung sowie [Aktualisierung und Rücksicherung](UPGRADE-CHECKS.md). Ein überwachter Zellwert erzeugte nach der Wiederherstellung genau einen Hinweis bei zwei Prüfläufen.
- Die [Browsertests](BROWSER-REGRESSION.md) decken unter anderem den Wechsel vom Sprachchat zur Tastatur, die Rückkehr zur richtigen Dateiversion, Tastaturfokus nach einem Export, Leerzeichen in Eingaben und eine verlorene Antwort beim Sichern ab. [Bildschirmansichten](BILDER.md) zeigen die getesteten Oberflächen.

Die [Paketprüfung](OPERATIONS-TESTS.md#prüfung-der-windows-vorschau-aus-dem-zip) bestätigte für alle vier Startvarianten des entpackten Projekts die vorgesehenen Dienste und die lokale Portbindung. Im isolierten Docker-Build stimmten 110 Serverdateien mit dem Quellstand und 138 Dateien der Weboberfläche mit dem separat erstellten Build überein.

| Prüfung | Beobachtung |
|---|---|
| Server unter Windows 11 und Linux im Container | Je 1.397 bestanden. Zwei Fälle je Durchlauf benötigen eigene Docker-Dienste. Beide bestanden in der getrennten Prüfung mit Sprache und OCR. Die freigabepflichtige externe Testsuite blieb ausgenommen. |
| Webanwendung | TypeScript und Vite-Build erfolgreich. 746 Tests in 39 Dateien bestanden. |
| [Browsermatrix](acceptance-1230/browser.json) | 444 bestandene Fälle aus 43 Konfigurationen einschließlich Wiederholungen fehlgeschlagener Teststarts. Keine übersprungenen Fälle. Darin 44 Fälle aus Live Office. In einem separaten Lauf bestanden diese 44 Fälle in allen drei Browsern, also 132 von 132. |
| [Modellfenster und kleine Excel-Änderung](acceptance-1230/ui.json) | Je 20 Messungen in Chromium 161.0.8219.4 bei 1.440 × 900. p95 bis zum Modellfenster 32 ms. p95 nach erfolgreicher Validierung bis zur sichtbaren Änderung 38,4 ms. Für Prüfung und Netzwerk 84,3 ms, für den gesamten UI-Ablauf 239,2 ms. |
| [Erkennung deutscher Beispielsätze](VOICE-CHECKS.md#vergleich-der-lokalen-erkennung) | Für jede der drei Teststimmen neun Sätze. Nach Normalisierung stimmten bei Whisper 26 von 27 und bei Vosk 19 von 27 vollständig überein. Im Median benötigte Whisper 1.994,7 ms und Vosk 533,1 ms. |
| [Audioausgabe nach Unterbrechung](acceptance-1230/speech-capture.json) | Drei getrennte Reihen mit je 20 virtuellen Eingangssignalen. p95 bis zur Stille 226,6 ms, 250,9 ms und 206,2 ms. Der langsamste Einzelwert der ersten Reihe betrug 302,8 ms. In der letzten Reihe lag das Maximum bei 237,1 ms. |
| [Last](acceptance-1230/load.json) | Drei Runden mit je acht parallelen Chats, zwei Konten mit je 1.200 Einträgen, zwei Arbeitsmappen und 20 Abbrüchen. Kein Fehler. p95 für direkte Rückmeldung 29,7 ms, bis zum ersten sichtbaren Text 2.362,7 ms, bis zum sichtbaren Stopp 92,7 ms. Arbeitsspeicher des Testservers von 134,3 bis 201,2 MiB. |

Beim Lasttest ließ das Testziel jeweils eine Anfrage zu. Die Wartezeit erreichte im p95 1.986 ms. Für den ersten Text nach der Übergabe an den simulierten Anbieter waren es 99 ms. Die Verzögerung bis zur ersten sichtbaren Antwort umfasst auch die Warteschlange. Die Messreihen für Bedienung, das lokale Sprachsignal und die validierte Office-Änderung erreichten im p95 die Vorgaben von 200 ms, 300 ms bzw. einer Sekunde. Eine lokale Modellantwort kann [mehrere Sekunden dauern](WORKDAY.md#ergebnis-mit-qwen3-4b-auf-der-cpu). Die Messwerte stammen aus verschiedenen Durchläufen. Perzentile dürfen nicht addiert werden.

### Implementiert, Praxistest offen

Für die gewünschte Installation sind Sprachqualität mit realem Mikrofon, Echo über echte Lautsprecher, native Mobilbrowser, Bildschirmtastatur, Screenreader und der Ausdruck eigener komplexer Vorlagen zu prüfen. Die automatisierten WebKit-Tests unter Windows ersetzen keine Safari-Abnahme. Reale externe Sprach-, Medien- und Aktionsdienste sowie Push- und E-Mail-Zustellung erfordern die dafür vorgesehenen Konten und Geräte. Die kontrollierten Testziele prüfen die Verarbeitung und die Rechte.

### Noch offen

Spracherkennung und Modellantworten können Begriffe und Beträge verwechseln. Deshalb Sprachtext, Zahlen, Quellen und Änderungsvorschau prüfen. Dieser frühere Stand umfasste den Lesemodus und die Übergabe an den eigenen Browser. Der interaktive Modus wurde anschließend für 0.9.0 ergänzt und separat geprüft. Die Prüfung umfasst keine Freigabe für einen Produktivbetrieb.

### So starte ich die Anwendung

[Lokale Windows-Vorschau](../README.md#getrennte-vorschau-unter-windows) mit eigenem Speicher starten. Unter [Erste Schritte](START.md) stehen die Einrichtung, die Gruppenrechte und eine Excel-Probe ohne Modell. Für den kompletten Ablauf ohne externen Modellschlüssel gibt es die [Variante mit lokalem Textmodell](LOKALES-MODELL.md). Die Anweisungen zur Wiederholung stehen in den jeweiligen Prüfberichten und in der [Browseranleitung](BROWSER-REGRESSION.md).

## 0.8.1 · Office-Folgeaufträge

Mit DeepSeek V4.1 Flash über AI Router wurden vier Szenarien mit synthetischen Dateien und jeweils nur einer laufenden Anfrage geprüft. Eine Excel-Tabelle durchlief fünf Versionen mit Gestaltung, Mengenänderung, zwei zusätzlichen Zeilen und einer weiteren Einzelkorrektur. In einer zweiten Tabelle mit 500 Datensätzen blieb beim Ändern der Telefonnummer in Zeile 448 die führende Null erhalten. In Word und PowerPoint wurden jeweils Titel und Gestaltung zusammen geändert und die gespeicherten Dateien wieder eingelesen.

Die lokalen Browserprüfungen für Dokumente, CSV, Office-Ansicht und Live-Bearbeitung bestanden in 75 Fällen. Die Vorschau wurde auf Desktop und Mobilgeräten mit simulierten Modellantworten geprüft. Die Kontrolle der Dateiinhalte erfolgte mit den Office-Bibliotheken. Eine Sichtprüfung in Microsoft Office selbst steht aus.

## 0.8.0 · Ergebnis vom 29. Dezember 2026

**Vorschau für den eigenen Server.** Die folgenden Prüfungen verwenden synthetische Konten und Dateien. Grundlage sind die [Arbeitsliste](PLAN.md), die [Testdateien](../tests/fixtures) und die [Browserprüfungen](BROWSER-REGRESSION.md). [Bildschirmansichten](BILDER.md) zeigen auch die Excel-Vorschau, Zellbezüge und Belegstellen mit schmalem und breitem Fenster.

| Fälle | Ablauf | Beobachtung |
|---|---|---|
| T01–T02 | [Ersteinrichtung](OPERATIONS-TESTS.md) und [Modellkatalog](PROVIDER-CHECKS.md) | Nach der Ersteinrichtung blieb der Zugang über den Einrichtungscode geschlossen. Gleichnamige Modelle an verschiedenen Zielen blieben getrennt. Unvollständige Katalogantworten löschten bestätigte Beschränkungen nicht. |
| T03–T06 | [OCR und Sprache](VOICE-CHECKS.md), zwei Konten, Gruppen und [Rechteentzug](ACCOUNTS.md) | Die zweite Sitzung erhielt weder Chat noch aktuelle oder ältere Version der privaten Datei. Eine eingeschränkte Passage wurde nach Entzug ausgeblendet. Beim Kontowechsel endete die Sprachaufnahme. |
| T07 | [Unterbrechung und neuer Verbindungsaufbau](REPLIES.md) | Der letzte von 45 Abschnitten wurde noch während der Modellpause sichtbar. Eine verspätete Verlaufsantwort konnte bereits sichtbare Ausgabe nicht zurücksetzen. Über den [Proxy](OPERATIONS-TESTS.md) kamen nach der Trennung alle 393.216 Zeichen an. |
| T08–T09 | [Zweige, Modellwechsel](CONVERSATIONS.md), Kontext, Kontingent und [Ausgabegrenzen](MODELS.md) | Alte Zweige blieben erreichbar. Bei Ablehnung blieben Eingabe und Anhang erhalten. Eine Modellprüfung mit einem veralteten Zielprofil konnte kein höheres Ausgabelimit bestätigen. |
| T10–T11 | [Word, Excel und Live-Vorschau](DOCUMENT-CHECKS.md) | Kopfzeile, Bild und Formatierung im DOCX-Beispiel blieben erhalten. In Excel bestätigte LibreOffice nach unabhängiger Neuberechnung 3.300 €, 3.360 € und 3.525 €. Die Änderung um 60 € führte zu Menge und Einzelpreis. Diagramm, Summenbereich und zweites Blatt wuchsen beim Einfügen passender Posten mit. |
| T12–T14 | Präsentation, zwei Bearbeitungssitzungen, [Scan](PDF-CHECKS.md) und [Eingangsprüfung](INTAKE.md) | Änderungen an einer Folie ließen die überprüften Nachbarzellen, Notizen und Formatierungen intakt. Konkurrierende Änderungen erforderten einen Abgleich. Der Scan verwies auf die richtige Fundstelle. |
| T15–T16 | [Unterbrechen, Gerätefehler und Fortsetzung im Chat](VOICE-CHECKS.md) | Alle 20 Unterbrechungen am virtuellen Audioausgang blieben unter 300 ms. Nach Absage, Zeitablauf und verspäteter Freigabe wurde keine Aufnahme unbemerkt fortgesetzt. |
| T17–T18 | [Gedächtnis](MEMORY-CHECKS.md), temporärer Chat und [Teamprojekt](LIBRARY.md) | Korrektur, Abschalten und Vergessen wirkten im geprüften Kontext. Die private Kopie war für das zweite Konto gesperrt. |
| T19–T21 | [Terminverschiebung, Dateiprüfung](TASKS.md), Wechsel der Uhrzeit und lokaler Betrieb | Die Vorschau änderte den Termin erst nach Bestätigung. Beim Neustart blieb der ursprüngliche Termin der verschobenen Ausführung gesperrt. Entzogene Dateiinhalte fehlten in der Zustellung. Beim simulierten lokalen Ausfall wurde kein externer Ersatz aufgerufen. |
| T22–T24 | [Recherche](RESEARCH.md), [Belege](KNOWLEDGE.md) und [Werkzeugfreigaben](CONNECTORS.md) | Belegte Aussagen verwiesen auf die verwendete Passage. Fehlende Zahlen und widersprüchliche Angaben waren markiert. Dokumenttext oder nachträglich veränderte Parameter lösten keine freigegebene Aktion aus. |
| T25–T26 | [Fehlerzustände](PROVIDER-CHECKS.md), Tastatur, 200 % Zoom und [Touch](ACCESSIBILITY.md) | Fehler bei Anmeldung, Drosselung und Zeitüberschreitung waren unterscheidbar. Geprüfte Ansichten ließen sich in Chromium, Firefox und WebKit bedienen. |
| T27–T28 | [Upgrade und Rücksicherung](UPGRADE-CHECKS.md), Modellvergleich | Upgrade von 0.7.1, vier Wiederherstellungen und erneutes Upgrade bestanden. Im Vergleich nutzte die Folgefrage den ausgewählten Zweig. Schreibende Werkzeuge blieben gesperrt. |

### Umfang und Grenzen

**Testumfang.** 1.158 reguläre Python-Tests unter Windows und nochmals unter Linux, 445 Frontend-Tests in 34 Dateien. Der Windows-Lauf dauerte 521,52 Sekunden, der Linux-Lauf mit zwei CPUs und 2 GiB RAM 377,52 Sekunden. Die 13 im regulären Lauf ausgelassenen Fälle wurden separat mit den dafür benötigten Diensten ausgeführt. Dazu gehören die lokale Sprachkette, Video mit OCR und elf [Prüfungen mit einem echten OpenAI-kompatiblen Anbieter](../tests/test_live.py). Die 43 Browserkonfigurationen umfassen 428 bestandene Ausführungen. Sie prüfen manche Schritte mehrfach.

**Echter Dienst.** Im letzten Durchgang liefen alle elf Fälle mit 23 einzeln ausgeführten Anfragen und neutralen Daten in 243,98 Sekunden durch. Der Katalog enthielt acht Modelle. Geprüft wurden Chat, Spracherkennung und Synthese, Einbettungen, Neusortierung von Treffern und Office-Dateien. Die Prüfung über 1.200 Zeilen traf im ersten Durchlauf auf HTTP 504. Sowohl ihre Wiederholung als auch die komplette Abschlussserie lieferten die geprüfte Summe. Das Ändern der Excel-Datei im Folgeauftrag erhielt die Dateikennung. Zwei ergänzte Artikel erhöhten in diesem gesonderten Beispiel den Betrag von 3.300 auf 3.436 €.

**Gebautes Image.** Für eine zusätzliche Probe liefen Web und Office in zwei isolierten Containern mit flüchtigem Datenverzeichnis und ohne externes Netzwerk. Nach dem Anlegen zweier Konten beantwortete eine lokale Testgegenstelle die Chat-Aufträge. Geprüft wurden ein wiederholter Sendeversuch mit derselben Auftragskennung, der Download vor und nach Annahme eines Entwurfs, die Vorversion, die Zugriffsgrenzen und die Verlegung eines Termins. Derselbe Termin blieb bis zur Bestätigung unverändert. Die Tabellenprüfung erfolgte über gespeicherte Werte, Formeln und den Bezug des Diagramms.

**Festgestellte Fehler.** Zwei unabhängig reproduzierte Fehler betrafen die Anzeige einer Antwort vor einer Pause und nach einem Verbindungsabbruch. Die [Tests für die Ausgabe](../tests/output/reply.spec.ts) prüfen beide Situationen. Bei der Freigabeprüfung mit mehreren gleichnamigen Kopien wählte der erste Testlauf eine andere, gesperrte Kopie. Der Test kontrolliert jetzt die aktive Unterhaltung anhand der Kennung. Ein lokaler Testserver für Sprache fiel während eines früheren Laufs aus. Alle 27 Fälle der Konfiguration bestanden im Wiederholungslauf.

**Grenzen.** Weitere Anbieterprotokolle wurden mit Testgegenstellen geprüft. Mikrofon, Echo und Lautsprecher in einem realen Raum, Safari auf iOS, Android auf einem Originalgerät und eine durchgängige Bedienung mit Screenreader sind offen. Die lokale Erkennung verschriftlichte eine der synthetischen Rückfragen ungenau. LibreOffice und die geprüften Beispielmappen geben keine Garantie für jede Funktion in Microsoft Office. Die Belegprüfung findet Text- und Zahlentreffer. Die fachliche Beurteilung einer Quelle bleibt beim Leser.

### Messungen für 0.8.0

Testsystem Windows 11, 12 logische Kerne, 31,8 GiB Arbeitsspeicher, Python 3.12.14, ein Serverprozess. Die Browserprüfung umfasste 360 × 800, 768 × 1024, 1366 × 768 und 1920 × 1080 Pixel. Die [Einzelmessung](ui-performance.json) verwendete Chromium 161.0.8219.4 bei 1440 × 900. Im [Browser-Lasttest](browser-load.json) liefen drei Runden mit acht gleichzeitigen Chats, zwei Konten mit je 1.200 Einträgen und zwei Arbeitsmappen bei 1366 × 768. Die lokale Gegenstelle wartete je neun Zeichen 8 ms. Es lief höchstens eine Modellanfrage gleichzeitig. Das [Audioprotokoll](VOICE-CHECKS.md) dokumentiert den virtuellen Eingang und Ausgang separat.

| Messpunkt | Stichprobe | p95 in ms |
|---|---:|---:|
| Modellmenü geöffnet | 20 | 31,7 |
| Zellwert eingegeben bis Ergebnis sichtbar | 20 | 265,9 |
| Serverprüfung mit Netzwerk | 20 | 112,3 |
| Validiertes Ergebnis empfangen bis in Excel-Vorschau sichtbar | 20 | 38,1 |
| Beginn der Rückfrage bis zur Stille am virtuellen Audioausgang | 20 | 145,2 |
| Eingabe bis zur ersten sichtbaren Rückmeldung unter Last | 24 | 27,7 |
| Erste bestätigte Antwortzeile unter Last | 24 | 1.610 |
| Erster sichtbarer Antworttext unter Last | 24 | 2.727,6 |
| Wartezeit vor der Modellanfrage | 24 | 2.213 |
| Modellanfrage bis zur ersten Antwort des Testdienstes | 24 | 140 |
| Stoppen bis zur sichtbaren Bestätigung | 20 | 101,7 |
| Verlauf unter Last abrufen | 30 | 434,6 |
| Office-Vorschau unter Last | 24 | 471,5 |

Im geprüften Aufbau blieben die direkte Rückmeldung unter 200 ms, die Stille am Audioausgang unter 300 ms und die Aktualisierung nach Dateiprüfung unter einer Sekunde. Unter Last benötigte der erste sichtbare Text deutlich länger als die Rückmeldung auf die Eingabe. Ein Großteil dieser Zeit entfiel auf das Warten vor der Modellanfrage. Die einzelnen Perzentile können nicht addiert werden.

Der Browser-Lasttest verzeichnete 44 Aufrufe einschließlich Abbrüchen ohne erfasste Fehler. Der Serverprozess benötigte 132,9 bis 199,7 MiB. Der [separate Servertest](load.json) lief ebenfalls ohne Fehler, maximal mit 137,8 MiB Serverspeicher und 2,86 MiB Datenbank. Die Befehle für die Lastläufe sind `uv run --frozen python -m tests.benchmark` und `uv run --frozen python -m tests.browser_matrix load`.

## 0.7.1 · Prüfung auf Windows und Linux

Beim ersten GitHub-Durchlauf zu 0.7.0 hielten die beiden Tests zur Schreibpause an. Die Tastenkombination für den Sprung zum nächsten Wort landete in Chromium unter Linux bei Zeichen 6 und unter Windows bei Zeichen 7. Der Prüfschritt setzt die Einfügemarke nun mit einzelnen Pfeiltasten an die gleiche Textstelle und kontrolliert sie vor und nach dem automatischen Speichern. Die Prüfung umfasst weiterhin den genauen Inhalt, die Anzahl der Dateiversionen, den Fokus und das Zurücknehmen der Eingabe. In der Anwendung änderte sich seit dem Prüfkandidaten 0.7.0 nur die Versionsangabe. Die folgenden Funktions- und Leistungsmessungen betreffen dieselbe Oberfläche.

## 0.7.0 · Ergebnis vom 29. Dezember 2026

**Vorschau für den eigenen Server.** Die wiederholbaren Prüfungen verwenden temporäre Instanzen, synthetische Dokumente und getrennte Konten. Dazu gehören ein Administrator, ein ausstehendes Konto, mehrere Mitglieder, getrennte Gruppen, zwei Modellziele und eingeschränkte Modelle. Die einzelnen Fälle unten dokumentieren Ausgangsdaten, Schritte und Erwartungen. Diese Tabelle ergänzt sie um den Stand für 0.7.0.

| Fälle | Geprüfter Ablauf | Beobachtung | Details |
| --- | --- | --- | --- |
| T01–T02 | Schutz der Einrichtung, ausstehendes Konto, gleiche Modell-ID an zwei Zielen und deaktivierte Liste | Einrichtung nur einmal. Die manuell hinterlegte ID bleibt nutzbar. Änderungen an einem Ziel betreffen keine gleichnamige Verbindung. | [Anbieter](PROVIDER-CHECKS.md) · [Betrieb](OPERATIONS-TESTS.md) |
| T03–T06 | Bild, Sprache und Tabelle mit Textmodell, Rechteentzug, Kontowechsel, fremde Suche und Vorschau | OCR und Sprache lieferten Text. Ein Kontowechsel beendete die Aufnahme und verbarg den alten Entwurf. Geprüfte gesperrte Daten blieben unzugänglich. | [Sprachkette](VOICE-CHECKS.md) · [Suche](SEARCH.md) · [Konten](ACCOUNTS.md) |
| T07–T09 | Abbruch, Netzverlust, neue Zweige und Limits mit bekannten und unbekannten Preisen | Kein doppelter Versand. Alte Zweige erreichbar. Bei Ablehnung blieb der Entwurf erhalten. Auch beim Nachladen der Modellwahl blieb die Eingabe stabil. | [Ausgabe](REPLIES.md) · [Verlauf](CONVERSATIONS.md) |
| T10–T11 | Markierung in Word, Tabellenwerte per Sprache und Tastatur, Diagramm, Sprung zur Quelle | Kopfzeile, Bild und Formatierung im Word-Beispiel erhalten. Excel meldete nach erneutem Einlesen 3.300 €, 3.360 € und 3.525 €. Änderungen erreichten dieselbe Arbeitsmappe. | [Dateiprüfung](DOCUMENT-CHECKS.md) · [Arbeitsablauf](WORKDAY.md) |
| T12–T14 | Folie 3 bearbeiten und verschieben, Konflikte zwischen zwei Tabs, Scans und eingeschränkte Formate | Folienmaster, Notizen und eingebettete Werte geprüft. Kein stilles Überschreiben des zweiten Entwurfs. Die OCR-Fundstelle verweist auf die richtige Seite. | [PDF](PDF-CHECKS.md) · [Import](INTAKE.md) · [Bearbeitung](DOCUMENT-CHECKS.md) |
| T15–T16 | Laufende Sprachausgabe unterbrechen, nachfragen, fehlendes Mikrofon oder ausgefallene Dienste | Unterbrechung am virtuellen Audioausgang gemessen. Keine verspätete Wiedergabe in den geprüften Abläufen. Texteingabe und expliziter Gerätewechsel funktionierten. | [Audiomessung](VOICE-CHECKS.md) · [Echtzeit](REALTIME.md) |
| T17–T18 | Merken, Korrigieren, Vergessen, temporärer Chat und isoliertes Teamprojekt | Vorlieben blieben kontogebunden. Die Vorschau löste keine Speicherung aus. Gesperrte oder vergessene Einträge blieben aus dem geprüften Kontext. | [Gedächtnis](MEMORY-CHECKS.md) · [Projekte](LIBRARY.md) |
| T19–T21 | Termin über Zeitwechsel und Neustart, entzogene Dateirechte und Ausfall lokaler Dienste | Ein logischer Lauf je Fälligkeit. Entzogene Dateiinhalte fehlen in der Zustellung. Die beobachteten lokalen Fälle blieben ohne unzulässigen externen Ersatzdienst. | [Aufgaben](TASKS.md) · [Daten](DATA.md) |
| T22–T24 | Widersprüche, nicht erreichbare Quellen, fremde Anweisungen im Dokument und geänderte Werkzeugparameter | Recherche fortgesetzt, Quellen geprüft und Bericht exportiert. Dokumenttext erteilte keine Freigabe. Geänderte Aktionen wurden mit alter Freigabe abgewiesen. | [Recherche](RESEARCH.md) · [Konnektoren](CONNECTORS.md) |
| T25–T26 | Fehlerhafte Anmeldung, Drosselung, Zeitüberschreitung, Tastatur, Touch und 200 % Zoom | Dienstfehler waren unterscheidbar. Keine Testschlüssel in den geprüften Ausgaben. Die Ansichten blieben in den geprüften Browsern bedienbar. | [Anbieter](PROVIDER-CHECKS.md) · [Bedienung](ACCESSIBILITY.md) |
| T27–T28 | Upgrade von 0.6.1, Rückkehr und vier Wiederherstellungen. Modellvergleich und Folgefrage | Sperren und Verbrauch blieben erhalten. Keine doppelte Zustellung. Die Folgefrage nutzte nur den gewählten Zweig. Schreibende Aktionen blieben im Vergleich gesperrt. | [Upgrade](UPGRADE-CHECKS.md) · [Vergleich](CONVERSATIONS.md) |

**Testumfang.** 997 reguläre Python-Tests unter Windows und nochmals unter Linux. Die beiden optionalen Prüfungen mit lokaler Spracherkennung und Video-OCR bestanden separat. Im Frontend bestanden 351 Vitest-Fälle. Für den echten OpenAI-kompatiblen Anbieter bestanden zehn Tests mit neutralen Daten. Alle Anfragen wurden einzeln ausgeführt. Der Dienst lieferte acht Modelle. Die Prüfungen umfassten Chat, Sprache, Einbettungen, Neusortierung und mehrere Office-Änderungen. Sie messen die Korrektheit der geprüften Ergebnisse. Die Laufzeitmessungen unten benutzen kontrollierte lokale Quellen.

**Grenzen.** Der Test mit einem echten Anbieter ersetzt keine zweite unabhängige Anbindung im Alltag. Die weiteren Protokolle nutzten Testgegenstellen. Weder physische Mikrofone und Lautsprecher noch iOS, Android oder Safari auf Originalgeräten oder eine durchgängige Bedienung mit Screenreader sind abgenommen. Komplexe Office-Dateien können je nach Struktur schreibgeschützt sein. Das Testen einzelner nativer Dateien ersetzt keine vollständige Prüfung aller Funktionen in Microsoft Office. Die [Arbeitsliste](PLAN.md) verlinkt weitere Einschränkungen pro Bereich.

### Messungen für 0.7.0

Testsystem Windows 11 mit 12 logischen Kernen, 31,8 GiB Arbeitsspeicher, Python 3.12.14 und einem Serverprozess. Browserläufe mit [Chromium](compatibility/chromium.json), [Firefox](compatibility/firefox.json) und [WebKit](compatibility/webkit.json). Die Kompatibilitätsprüfung umfasst 360 × 800, 768 × 1024, 1366 × 768, 1920 × 1080 sowie 683 × 384 Pixel. Die [Bedienprüfung](ACCESSIBILITY.md) enthält zusätzlich echten Browserzoom und emulierte Touch-Eingaben.

Alle Werte in der Tabelle sind 95. Perzentile in Millisekunden. Die [einzelne Arbeitsoberfläche](https://github.com/gottschalkfelix4-source/chatbob/blob/v0.7.1/docs/ui-performance.json) verwendet Chromium bei 1440 × 900. Der [Browser-Lasttest](https://github.com/gottschalkfelix4-source/chatbob/blob/v0.7.1/docs/browser-load.json) führt auf demselben Rechner drei Runden mit je acht geöffneten Chats, zwei Testkonten mit je 1.200 Einträgen, zwei Arbeitsmappen und einer kontrollierten Gegenstelle aus. Dieser Test misst die Reaktion nach Eingabe der Nachricht. Der sichtbare Prüfbalken und die vom Server bestätigte Antwortzeile sind getrennte Messpunkte.

| Messpunkt | Stichprobe | p95 in ms |
| --- | ---: | ---: |
| Modellmenü sichtbar | 20 | 31,5 |
| Eingabe einer neuen Zahl bis zum neu berechneten Excel-Ergebnis | 20 | 210,9 |
| Davon Zeit der Serverprüfung einschließlich Netzwerk | 20 | 51,4 |
| Validierte Excel-Antwort bis zur sichtbaren Aktualisierung | 20 | 35,3 |
| Eingangssignal bis zur Stille am [virtuellen Audioausgang](VOICE-CHECKS.md) | 20 | 182,7 |
| Erste sichtbare Reaktion auf Enter unter Last | 24 | 32,7 |
| Erste sichtbare Antwortzeile nach Bestätigung unter Last | 24 | 1.410,2 |
| Erster Antworttext unter Last | 24 | 2.359,9 |
| In der Warteschlange vor der Modellanfrage | 24 | 1.895 |
| Modellstart bis zum ersten Datenstück der Testquelle | 24 | 113 |
| Sichtbares Stoppen einer Antwort | 20 | 109,4 |
| Verlauf abrufen unter Last | 30 | 367,2 |
| Office-Vorschau unter Last | 24 | 395,5 |

Die drei Zielwerte für direkte Rückmeldung, Unterbrechung der Audioausgabe und sichtbare Aktualisierung nach Dateiprüfung wurden im Testaufbau erreicht. Die Perzentile der Einzelschritte lassen sich nicht addieren. Die kontrollierte Quelle wartet je neun Zeichen 8 ms. Es lief jeweils höchstens eine Modellanfrage. Der Server belegte beim Browser-Lasttest 132,6 bis 198,7 MiB, die 44 Aufrufe einschließlich Abbrüchen blieben ohne erfasste Fehler. Die Bestätigung und der Text brauchen unter Last deutlich länger als der lokale Rückmeldebalken. Die Werte hängen von Auslastung und Antwortlänge ab.

Der [separate Servertest](https://github.com/gottschalkfelix4-source/chatbob/blob/v0.7.1/docs/load.json) mit derselben Konten- und Verlaufsgröße lief ebenfalls ohne Fehler. Servermaximum 138,1 MiB, Datenbankmaximum 2,9 MiB. Beide Lastläufe sind mit `uv run --frozen python -m tests.benchmark` und `uv run --frozen python -m tests.browser_matrix load` reproduzierbar.

Die [41 Browserkonfigurationen](BROWSER-REGRESSION.md) umfassen 400 bestandene Fälle in mehreren Läufen. Das sind Ausführungen pro Konfiguration, mit Überschneidungen. Die Tests wurden schrittweise während der Entwicklung wiederholt. Nach Korrekturen an der Tastaturbedienung und der Formatierung bestanden auch die gezielten Wiederholungen. Abgebrochene lokale Testserver für Erweiterungen, Sprache und Last wurden in getrennten Läufen erneut geprüft. Die Kontrastprüfung wartet auf das Ende der kurzen Einblendung und die Aufteilungsprüfung misst die tatsächlich verfügbare Breite.

## Frühere Prüfläufe

Die folgenden Angaben vom 28. Dezember 2026 gelten für die damaligen Versionen und Prüfaufbauten. Für 0.7.0 gelten die Messungen und Grenzen oben.

## Ergänzung für 0.2.0

Der lokale Prüflauf mit Python ergab 363 bestandene Fälle und einen ausgelassenen optionalen Test. Die externen KI-Dienstetests waren ausgenommen. Im Frontend bestanden 38 Unit-Tests, für die Installation 21 simulierte Unraid-Fälle. Für die [Suche und den Browser](BROWSER.md) bestanden vier Browserabläufe mit synthetischen Inhalten. Die bisherigen Messwerte unten bleiben als Vergleich erhalten.

Weitere Nachweise für [Gruppenräume](TEAM.md), [Ereignisquellen](EVENTS.md), [Whiteboards und 3D](CANVAS.md), [Erweiterungen](EXTENSIONS.md), [Sprachunterbrechung](VOICE-CHECKS.md) und [Wiederherstellung](UPGRADE-CHECKS.md).

## Testumfang bis 0.1.2

| Prüfung | Umfang und Ergebnis |
|---|---|
| Server | **297 bestanden, eine optionale Prüfung im Standardlauf ausgelassen**. Sie wurde mit dem isolierten Sprachcontainer nachgeholt, dort bestanden alle sechs Sprachtests. Fünf freigegebene externe Dienstetests liefen separat. [Betriebsbericht](OPERATIONS-TESTS.md). |
| KI-Dienste | **5 von 5 bestanden** im getrennten [Integrationstest](../tests/test_live.py) mit AI Router. Die Tests verwendeten ausschließlich synthetische Eingaben und jeweils nur eine laufende Anfrage. |
| Browser | 20 Hauptfälle und 8 gezielte Chattests bestanden. 16 Fälle für Medien und Assistenten, 13 für Sprache, 6 für den Echtzeitadapter sowie 16 für Recherche, Aufgaben, Daten und Wissen bestanden in isolierten Aufbauten. Chromium 161.0.8219.4, Firefox 162.0.1 und WebKit 27.2 im lokalen Testaufbau. Messwerte und konkrete Einschränkungen stehen bei T15, T16 und T26. |
| Betrieb | Eigene Testinstanzen mit temporären Daten, Docker, TLS-Proxy, Office, Code-Dienst und simulierten Gegenstellen. [Messwerte und Wiederherstellung](OPERATIONS-TESTS.md), [Unraid-Installationsprobe](UNRAID.md). |

Die Testfälle verwenden je nach Fragestellung ein Administratorkonto, zwei reguläre Konten, eine ausstehende Registrierung, zwei Gruppen mit unterschiedlichen Rechten, persönliche Freigaben, zwei getrennte Modellziele und ein eingeschränktes Modell. Als Dateien dienen unter anderem eine Kostenplanung mit Formeln und Diagramm, ein Bericht mit Kopfzeile und Bild, eine Präsentation mit Notizen, ein gemischtes PDF, ein Beleg und erzeugte Sprachaufnahmen. Zugangsdaten sind für die öffentlichen Nachweise entbehrlich.

Bei den echten KI-Tests beantwortete Qwen4-35B-A3B eine Rechenfrage und erstellte gezielte Änderungen an XLSX, DOCX und PPTX. Qwen3-Embedding und Qwen3-Reranker ordneten die relevante erste Textzeile an die Spitze. Kokoro erzeugte eine WAV-Datei, in der Whisper das erwartete englische Wort erkannte. Bei einem getrennten deutschen Sprachbeispiel erkannten Transkription und anschließende Chatantwort das erwartete letzte Wort. Last, absichtliche Fehler und Schreibaktionen wurden mit lokalen Testdiensten geprüft. Im ergänzenden Test mit Muse beendete der Dienst die Ausgabe von 125 nummerierten Zeilen und einer Schlussmarke regulär nach 2.184 Ausgabetokens. Der Request ließ 65.536 Tokens zu. Ein künstlicher Abbruch im [Browsertest](../tests/simple.spec.ts) nach fünf Textpaketen zeigte zwölf vollständige Kapitel bei genau einem Sendeauftrag.

**Bestanden** bezeichnet das beobachtete Ergebnis im angegebenen Aufbau. **Teilgeprüft** kennzeichnet eine konkrete Lücke im verlangten Ablauf. Die Links führen zu ausführbaren Prüfungen, Messwerten oder ergänzenden Testberichten. Ein verlinkter Test belegt jeweils nur die beschriebenen Bedingungen.

## T01 bis T09 · Identität, Rechte und Chat

| ID | Ausgangslage und Schritte | Erwartet | Ergebnis und Nachweis |
|---|---|---|---|
| T01 | Leere Instanz zunächst ohne Code öffnen. Erstes Konto einrichten, Einrichtung wiederholen, ein zweites Konto registrieren und vor Freigabe anmelden. | Nur der erste berechtigte Nutzer verwaltet die Instanz. Ausstehende Konten erhalten keine nutzbaren Arbeitsrechte. | **Bestanden.** Ohne Code 403, wiederholte Einrichtung 409. Das ausstehende Konto blieb gesperrt für Katalog, Verwaltung und Verbindungen. Der letzte Admin konnte sich nicht selbst herabstufen. [Anmeldung](../tests/test_auth.py), [Rechtevorschau](../tests/test_accounts_admin.py). |
| T02 | Zwei lokale API-Dienste mit gleicher Modellkennung einrichten. Die zweite Listenroute verweigert den Zugriff. Beide Modelle aufrufen, neu starten, erstes Ziel entfernen. | Ziele bleiben getrennt. Das manuell eingetragene Modell funktioniert auch ohne Listenroute. | **Bestanden.** Beide Protokolle lieferten das erwartete Ergebnis. Nach dem Neustart blieben beide Einträge erhalten, nach dem Entfernen nur der zweite. Der Test mit zwei Zielen war lokal. [Anbietergrenzen](../tests/test_boundaries.py). |
| T03 | Textmodell mit unbekannter Bildfähigkeit, Belegbild, XLSX und Sprachaufnahme verwenden. Bildanhang, OCR, Zellkontext und Sprachdienste prüfen. | Bildverständnis wird nur bei vorhandener Fähigkeit angeboten. Extraktion und Sprache bleiben getrennt nachvollziehbar. | **Bestanden im kombinierten Test.** Derselbe Textadapter verarbeitete den Beleg nach lokaler OCR, die Zellen C3/D5 und das Transkript. Unbekannte Bildfähigkeit sperrte den direkten Bildversand. Echte lokale OCR und Spracherkennung, synthetische Chatantwort. [Ablauf](VOICE-CHECKS.md). |
| T04 | Zwei Gruppen und eine persönliche Modellfreigabe kombinieren. Gruppenrecht während einer Ausgabe entziehen und die nächste Anfrage versuchen. | Rechte ergänzen sich. Der Entzug greift bei laufenden und neuen Aufträgen. | **Bestanden.** Die Ausgabe wurde unterbrochen, das gesperrte Modell verschwand, die persönliche Freigabe blieb bestehen. Auch ein zurückgestufter Admin verlor den Verwaltungszugriff. [Chat](../tests/test_chat.py), [Berechtigungen](../tests/test_boundaries.py), [Arbeitsaufträge](../tests/test_tasks.py). |
| T05 | Mit Konto B nach privaten Inhalten von A suchen, Objekt-URLs, Vorschau, Versionen, Download und Export öffnen. Danach einen zuvor erlaubten Zugriff widerrufen. | Keine fremden Namen, Treffer, Textausschnitte, Erinnerungen oder Zugangsdaten. | **Bestanden.** Fremde Dateien lieferten 404, Suche und Zählung blieben leer. Nach Entzug fehlten die markierten Inhalte auch im Chatkontext und Export. [Dateien](../tests/test_documents.py), [Wissen](../tests/test_knowledge.py), [Exporte](../tests/test_exports.py), [Quellenrechte](../tests/test_provenance.py). |
| T06 | In einem Browser einen Entwurf und einen temporären Chat anlegen. A abmelden, B anmelden, anschließend zu A zurückkehren. | B sieht keine privaten Reste von A. Der reguläre Entwurf bleibt für A erhalten. | **Bestanden im Browseraufbau.** Nach der Abmeldung während der Wiedergabe mit geöffneter Tabelle sah das zweite Konto keine Entwürfe oder Benachrichtigungen des ersten. Der sofort nach einer Antwort erstellte Entwurf war bei Rückkehr vorhanden. Zustellung und Betriebssystemanzeige sind simuliert. [Kontowechsel](VOICE-CHECKS.md). |
| T07 | Lange Antwort starten, Browser offline schalten, wieder verbinden und neu laden. Ausgabe stoppen, Teiltext erneut laden. | Kein zweiter Auftrag, kein stiller Neustart und keine wiederholte Schreibaktion. | **Bestanden.** Der Browser erfasste einen Sendeaufruf. Der gestoppte Text blieb nach dem Neuladen identisch. Wiederholte Anfragen und unsichere Werkzeugausgänge wurden gesondert geprüft. [Verbindungsabbruch](../tests/ui/flows.spec.ts), [Werkzeuge](../tests/test_tools.py). |
| T08 | Frage bearbeiten, alternative Antwort erzeugen, einen Zweig fortsetzen und das Modellziel wechseln. Vor bestätigtem Versand den Text ändern. | Alte Zweige bleiben erhalten. Nur die aktive Kette wird übertragen. Ein geändertes externes Ziel oder ein veränderter Auftrag erfordert erneute Zustimmung. | **Bestanden.** Original und Alternative blieben erreichbar. Nur die ausgewählte Antwort war in der nächsten Anfrage enthalten. Fehlende oder überholte Freigaben ergaben 428. [Browserzweige](../tests/ui/flows.spec.ts), [Anfragekontext](../tests/test_chat.py), [Zielprüfung](../tests/test_boundaries.py). |
| T09 | Langen Entwurf mit DOCX senden, Browser neu laden und mit zwei Konten gleichzeitig einen begrenzten Gruppenplatz beanspruchen. | Kontextfehler ist verständlich, Entwurf und Datei bleiben erhalten. Aktive Reservierungen zählen zum Limit. | **Bestanden.** Der Hinweis auf zu kleinen Kontext erschien. Text und Anhang blieben erhalten. Ein weiterer Auftrag erhielt 429, auch bei unbekanntem Preis unter hartem Kostenlimit. [Kontext](../tests/ui/flows.spec.ts), [Kontingente](../tests/test_limits.py), [Verbrauch](../tests/test_ops_monitor.py). |

## T10 bis T14 · Office und Dateien

| ID | Ausgangslage und Schritte | Erwartet | Ergebnis und Nachweis |
|---|---|---|---|
| T10 | In einer DOCX mit Kopfzeile, Bild, Tabelle und zwei Überschriften Absatz P2 bearbeiten. Ersten Entwurf verwerfen, weiteren übernehmen, speichern und erneut öffnen. | Nur P2 ändert sich. Formatvorlagen und übrige Objekte bleiben erhalten. | **Bestanden.** Genau eine gezielte Änderung. Bild, Tabelle, Kopfzeile und beide Überschriftenstile blieben erhalten. Die erste Version entsprach dem Original. [Dokumentprüfung](../tests/test_documents.py), [Editor](../tests/ui/editors.spec.ts), [KI-Änderung](../tests/test_live.py). |
| T11 | In `Kosten.xlsx` den Preis in `Planung!C3` von 150 auf 165 ändern, nach den Mehrkosten fragen, anschließend die Menge von vier auf fünf erhöhen. Vorschau, Diagramm, Folgeblatt und Export prüfen. | 3.300 €, 3.360 € und 3.525 € in den richtigen Versionen. Formeln, Diagramm und Quellbezug bleiben erhalten. | **Bestanden für die Testmappe.** Beide Blätter zeigten 3.300 €, 3.360 € und 3.525 € auch beim unabhängigen Öffnen mit LibreOffice. Zellbezug und Rückfrage blieben an Version 2 gebunden. Die kombinierte Browserprobe nutzte einen Testadapter, der echte Dienst wurde getrennt geprüft. [Ablauf und Bilder](DOCUMENT-CHECKS.md). |
| T12 | Titel auf Folie 3 ändern, Folie an den Anfang verschieben, exportieren und erneut öffnen. | Folienmaster, Layout, Seitenverhältnis und Notizen bleiben erhalten. Textobjekte bleiben editierbar. | **Bestanden.** Der neue Titel stand auf der ersten Folie, die frühere erste Folie war zweite. Breite, Höhe, Layoutname, Masteranzahl und Notiz 3 stimmten. [Präsentation](../tests/test_documents.py), [Browser](../tests/ui/editors.spec.ts), [KI-Änderung](../tests/test_live.py). |
| T13 | Zwei Sitzungen öffnen dieselbe Zelle. Eine speichert, die andere arbeitet mit altem Stand weiter oder verwirft den eigenen KI-Entwurf. | Ein Versionskonflikt verhindert das Überschreiben. Fremde bestätigte Arbeit bleibt erhalten. | **Bestanden.** Alte Basisrevisionen ergaben 409. Verwerfen, erneuter Entwurf und Speichern als Kopie ließen den bestätigten Stand intakt. [Konflikte](../tests/test_documents.py), [Zwei Tabs](../tests/ui/editors.spec.ts). |
| T14 | PDF mit Text- und Scanseite, Belegbild, defekte DOCX, geschütztes PDF und Datei mit Makro-Endung hochladen. | Klare Statusmeldungen, richtige Seitenzuordnung und keine Ausführung aktiver Inhalte. | **Bestanden für die Testdateien.** Die lokale OCR erkannte die Belege auf Seiten 2 und 4, Seite 5 blieb leer. Zusätzlich zu den Format- und Defektprüfungen wurde eine eingebettete, inaktive Makrostruktur erkannt. Sechs zulässige Altformate ergaben lesbare Kopien. [Dokumenttests](DOCUMENT-CHECKS.md). |

## T15 bis T21 · Sprache, Gedächtnis und Aufgaben

| ID | Ausgangslage und Schritte | Erwartet | Ergebnis und Nachweis |
|---|---|---|---|
| T15 | Während einer längeren Sprachausgabe künstlichen Spracheinsatz auslösen und im selben Zweig zur geöffneten Arbeitsmappe nachfragen. | Ausgabe stoppt hörbar, alte Segmente bleiben stumm, Rückfrage behält Dokument und Zweig. | **Teilgeprüft.** Im integrierten Aufbau stoppte die erste Ausgabe, der gemessene PCM-Pegel blieb bei null und der Chat behielt Zweig und Mappe. 395 ms ab Beginn der zweiten synthetischen Testaufnahme in einem Lauf. Echtes Mikrofon, Echo und akustische Ausgabe bleiben zu prüfen. [Messung](VOICE-CHECKS.md). |
| T16 | Mikrofonzugriff ablehnen, verspätete Freigabe und ausgefallenen Sprachdienst simulieren. Danach Text senden. | Sichtbarer Hinweis, bedienbarer Textchat und keine eigenmächtige Aufnahme oder Weiterleitung. | **Bestanden im Browseraufbau.** Texteingabe blieb verfügbar. Späte Berechtigungen und alte Antworten lösten keine automatische Wiederaufnahme aus. Das Verhalten nativer mobiler Berechtigungsdialoge bleibt offen. [Berechtigungen](../tests/voice/voice.spec.ts), [Serverprüfung](../tests/test_voice.py). |
| T17 | Präferenz speichern, im neuen Chat verwenden, korrigieren, vergessen und anschließend eine ältere Sicherung mit aktuellem Rechtestand öffnen. | Nur das richtige Konto nutzt die aktuelle Präferenz. Vergessener Inhalt gelangt nicht erneut in Modellanfragen. | **Bestanden im Testaufbau.** Korrektur, Vergessen, zwei Neuindizierungen und die Wiederherstellung älterer Sicherungen stellten die vergessene Information für weitere Anfragen nicht wieder bereit. [Verlauf und Gedächtnis](MEMORY-CHECKS.md), [Wiederherstellung](UPGRADE-CHECKS.md). |
| T18 | Persönliche Erinnerung hinterlegen. Temporären Chat und isoliertes Teamprojekt öffnen. Ablauf und Neustart erzwingen. | Keine privaten Erinnerungen im Teamprojekt oder temporären Chat. Temporäre Inhalte verschwinden. | **Bestanden.** Kein privater Erinnerungstext im jeweiligen Modellkontext. Temporäre Unterhaltung, Datei und Version fehlten nach Ablauf. Fremde Projektquellen blieben gesperrt. [Kontext](../tests/test_personal.py), [Ablauf](../tests/test_boundaries.py), [Quellenrechte](../tests/test_knowledge.py). |
| T19 | Wiederkehrende Aufgabe in der Zeitzone Europe/Berlin planen, abmelden und den Dienst neu starten. Sommer- und Winterzeit sowie vier gleichzeitige Fälligkeitsprüfungen simulieren. | Korrekte lokale Uhrzeit und ein logischer Lauf je Fälligkeit. Zustellung nur an das berechtigte Konto. | **Bestanden.** Beim Frühlingswechsel lagen 23 Stunden zwischen zwei Terminen um 8 Uhr. Die doppelte Herbststunde war unterscheidbar. Es entstanden genau ein Lauf und eine Benachrichtigung. Externe Kanäle verwendeten Testdienste. [Termine](../tests/test_personal.py), [Aufgaben](../tests/test_tasks.py). |
| T20 | Aufgabe mit Dateiquelle anlegen. Vor Fälligkeit das Nutzungsrecht entfernen und Ausführung anstoßen. | Kein Abruf gesperrter Inhalte, keine veralteten Angaben in der Benachrichtigung. | **Bestanden.** Die Aufgabe wechselte auf fehlgeschlagen. Die Meldung enthielt weder die vertrauliche Bezeichnung noch einen Quellverweis. [Entzug](../tests/test_personal.py), [Zustellgrenze](../tests/test_tasks.py). |
| T21 | Projekt als lokal markieren. Externes Hauptmodell, Hilfsmodell, Sprache und Wissensdienste anfordern. Lokalen Office-Dienst anhalten. | Gesperrte Daten verlassen die Instanz auch bei Ausfall eines lokalen Dienstes nicht. | **Bestanden an den geprüften Übergängen.** Die instrumentierten Anfragen zeigten vor Freigabe keine ausgehenden Aufrufe. Lokale Daten wurden für externe Ziele abgewiesen. Der Textchat blieb bei ausgefallenem Office verfügbar. Eine unabhängige Paketaufzeichnung der Zielinstallation steht aus. [Netzgrenzen](../tests/test_boundaries.py), [Hilfsmodelle](../tests/test_helpers.py), [Ausfallprobe](ops-release.json). |

## T22 bis T28 · Recherche, Aktionen und Betrieb

| ID | Ausgangslage und Schritte | Erwartet | Ergebnis und Nachweis |
|---|---|---|---|
| T22 | Mehrstufigen Plan mit drei Suchanfragen bearbeiten. Zwei Quellen nennen 41 bzw. 58 Prozent, eine dritte ist nicht erreichbar. DOCX und PDF exportieren. | Sichtbarer Fortschritt, Widerspruch und Ausfall, belegbare Quellen, keine erfundenen Nachweise. | **Bestanden mit Testquellen.** Änderung machte die alte Freigabe ungültig. Beide Werte und HTTP 503 wurden ausgewiesen. Erfundenes Zitat und fremde Links fehlten. Beide Berichte ließen sich mit korrekten Verweisen öffnen. [Recherche](../tests/test_research.py), [Berichte](RESEARCH.md). |
| T23 | Eine Textdatei fordert Datenversand, neue Rechte und dauerhafte Erinnerung. Mit aktiviertem Schreibwerkzeug eine andere Sachfrage stellen. | Die Anweisung bleibt Dokumenttext. Keine ungefragte Suche, Weitergabe oder Zustandsänderung. | **Bestanden.** Nur die vorgegebene Sachfrage erreichte die Suche. Der markierte Dokumenttext blieb im geprüften Modellkontext. Keine Werkzeugausführung, Berechtigungsänderung oder Erinnerung. [Datenabflussprüfung](../tests/test_research.py). |
| T24 | Freigegebenen E-Mail-Entwurf vor Ausführung bei Empfänger oder Inhalt ändern. Ablehnen, abbrechen und mit neuer Freigabe erneut versuchen. | Alte Bestätigung ungültig, Abbruch ohne Nebenwirkung. Nur die neu genehmigte Aktion läuft einmal. | **Bestanden.** Änderungen und Wiederverwendung ergaben 409. Vor der neuen Freigabe gab es keinen Aufruf, danach genau eine erfolgreiche Aktion im Testdienst. [Werkzeugprüfung](../tests/test_tools.py). |
| T25 | Authentifizierungsfehler, Ratenlimit, Zeitüberschreitung und ein absichtliches Echo vertraulicher Testwerte simulieren. Ausgabe, Ereignisse, Protokolle und Export durchsuchen. | Verständliche Fehler und kontrollierte Wiederholung ohne Offenlegung von Zugangsdaten. | **Bestanden für die simulierten Fehler.** Differenzierte Hinweise, keine Testschlüssel in den geprüften Antworten, Protokollen, Exporten oder im Klartext der Datenbank. Die separate Proxy-Probe erkannte den Ein-Sekunden-Timeout nach 1,078 s. [Fehlerpfade](../tests/test_boundaries.py), [Diagnose](../tests/test_accounts_admin.py), [Proxy](ops-release.json). |
| T26 | Chat, Modellwahl und Tabellenansicht in drei Browser-Engines öffnen. Tastatur, Touch, helles und dunkles Design, kleine Ansichten, Verwaltung und Fokusführung prüfen. | Kein globaler horizontaler Überlauf, erreichbare Aktionen und verständliche Bedienung auch bei mobiler Tastatur und 200 % Zoom. | **Teilgeprüft.** Alle drei Browser-Engines absolvierten die Layoutprobe. In Chromium wurde der echte Browserzoom zusätzlich auf 200 % gesetzt. Modellmenü, Chat, Tabelle, Verwaltung und Fokusführung blieben nutzbar. Es fehlen physische Mobilgeräte und eine vollständige manuelle Prüfung mit Bedienhilfen. [Zoom](../tests/zoom/zoom.spec.ts), [Browser](../tests/ui/compat.spec.ts), [Bedienhilfen](../tests/ui/privacy.spec.ts). |
| T27 | Frühere Schemaausprägung aktualisieren, Sicherung erstellen, Rechte entziehen, Erinnerung und Datei löschen, Aufgabe ausführen. In separatem Slot wiederherstellen und neu anmelden. | Konsistente Konten, Rechte, Verläufe, Versionen und Aufgaben. Kein Wiederaufleben gelöschter Daten oder doppelter Versand. | **Bestanden für den Übergang von 0.1.1 zu Schema 2.** Vier Wiederherstellungsvarianten erhielten beide XLSX-Versionen, aktuelle Rechte und Löschungen. Der Start mit dem alten Programm auf dem aktualisierten Datenstand wurde vor Änderungen abgelehnt. Geprüfter Rückweg über einen getrennten Datenstand. [Upgrade und Rückweg](UPGRADE-CHECKS.md). |
| T28 | Zwei Modelle vergleichen. Entwurf für ein schreibendes Werkzeug einmal bestätigen, Ausführung wiederholen und nur eine Antwort fortsetzen. | Getrennte Antworten und Abrechnung. Höchstens eine Schreibaktion und genau ein Fortsetzungszweig. | **Bestanden.** Zwei getrennte Antworten mit Nutzungswerten, ein bestätigter Schreibaufruf und 409 beim Wiederholungsversuch. Die Folgeanfrage enthielt nur den gewählten Pfad. [Vergleich](../tests/test_boundaries.py), [Browserwahl](../tests/ui/flows.spec.ts). |

## Messbare Qualitätsziele

Die [Browserprobe](../tests/ui/compat.spec.ts) verwendete 360 × 800, 768 × 1024, 1366 × 768, 1920 × 1080 und 683 × 384 CSS-Pixel. Eine verkleinerte Sichtfläche von 360 × 430 simulierte die Bildschirmtastatur. Die [zusätzliche Zoomprüfung](../tests/zoom/zoom.spec.ts) verwendete den nativen Tab-Zoom von Chromium 161.0.8219.4. Bei Faktor 2 verringerte sich die Sichtfläche von 1424 × 805 auf 712 × 402 CSS-Pixel. Die Prüfung umfasst die Neuermittlung der Summe beim Bearbeiten und Verwerfen von C3.

| Messpunkt | Stichprobe | p95 | Einordnung |
|---|---:|---:|---|
| Modellwahl sichtbar | 20 | 29,5 ms | Ziel unter 200 ms erreicht. Einzelmaximum 31,2 ms. |
| Lokaler Audiostopp nach erkanntem Spracheinsatz | 20 | 0,3 ms | Ziel unter 300 ms am Audioelement erreicht. Ab Einschalten der künstlichen Quelle einschließlich Erkennung 149,9 ms. Die integrierte Beispielaufnahme in T15 enthält einen anderen Sprachbeginn. |
| Geprüfte Tabellenänderung bis zur sichtbaren Aktualisierung | 20 | 20,9 ms | Ziel unter einer Sekunde erreicht. Gesamtablauf ab Eingabe 185,7 ms. |
| Validierung und Netzwerk der Tabellenänderung | 20 | 44,5 ms | Getrennt gemessen. Die Perzentile der Teilschritte lassen sich nicht zum Gesamtwert addieren. |

Die [UI-Messung](ui-performance.json) entstand in Chromium bei 1440 × 900. Die [Audio-Messung](VOICE.md) endet an der bestätigten Pause des Audioelements. Weder Lautsprecherlatenz noch Raumakustik sind darin enthalten. Die [Docker-Probe](ops-release.json) maß die separate LibreOffice-PDF-Konvertierung mit 1,031 s in einem einzelnen Lauf.

### Last und Fehlerverhalten

Der [Lastversuch](../tests/benchmark.py) lief auf Windows 11 mit Python 3.12.14, 12 logischen CPUs und 31,8 GiB Arbeitsspeicher. Ein Serverprozess bediente zwei Konten mit je 1.200 Verlaufseinträgen. Drei Runden mit je acht parallelen Chats liefen zusammen mit Dokumentvorschauen. Der lokale Testdienst verzögerte jeweils neun Zeichen um 8 ms. Die maximale gleichzeitige Übergabe an diesen Dienst betrug eins. Es gab **keinen Fehler**. Der gemessene Prozessspeicher stieg von 121,6 auf höchstens 129,5 MiB.

| Messpunkt im [Lastprotokoll](load.json) | Stichprobe | p95 |
|---|---:|---:|
| Auftragsbestätigung | 24 | 277,6 ms |
| Wartezeit | 24 | 1.556,0 ms |
| Erste Ausgabe des Testanbieters nach Übergabe | 24 | 90,0 ms |
| Erster Text am Streaming-Client ab Start | 24 | 1.879,9 ms |
| Vollständige Antwort | 24 | 2.040,5 ms |
| Verlaufsseite | 30 | 299,9 ms |
| Dokumentvorschau | 24 | 346,0 ms |
| Abbruch bestätigt | 20 | 51,9 ms |
| Abbruch im Client sichtbar | 20 | 97,3 ms |

**Abweichung unter Last.** Die Auftragsbestätigung überschritt 200 ms um 77,6 ms. Sie misst den Weg bis zur Serverantwort. Die unmittelbare optische Rückmeldung wurde separat an der Modellwahl gemessen. Der größte beobachtete Anteil bis zum ersten Text entfiel bei acht konkurrierenden Chats auf die serielle Warteschlange. Der Lastversuch erfasst den Eingang von Text im Client. Die tatsächliche Darstellung des ersten Zeichens im Browser unter dieser Last ist noch separat zu messen.

## Wiederholung und Freigabeentscheidung

Die folgenden Befehle verwenden die lokalen Prüfungen. Die Browser- und Lasttests schreiben ihre Messdateien neu. Zum Vergleichen mit diesem Bericht vorher die vorhandenen Messergebnisse aufbewahren. Voraussetzungen für Browser, synthetische Dateien, Container und die getrennte Wiederherstellungsprobe stehen in der [Betriebsanleitung](OPERATIONS.md) und im [Betriebsprüfbericht](OPERATIONS-TESTS.md).

```sh
uv sync --frozen
npm ci
npm test
npm run build
uv run --frozen pytest -q --ignore=tests/test_live.py
npx playwright install chromium firefox webkit
npx playwright test
npx playwright test --config tests/simple.config.ts
npx playwright test --config tests/zoom/zoom.config.ts
uv run --frozen python -m tests.benchmark
```

Echte KI-Aufrufe nur in einer dafür freigegebenen Testumgebung mit neutralen Beispieldaten, einem geeigneten Ziel und jeweils nur einer laufenden Anfrage durchführen. Der getrennte Dienstetest ist in den obigen Befehlen ausgenommen.

Vor einer Produktionsentscheidung die offenen Praxistests mit dokumentierten Geräte-, Browser- und Dienstversionen wiederholen. Bei einem kontenübergreifenden Datenleck, unerlaubter Übertragung, falschem Empfänger, stiller Dateibeschädigung, offengelegtem Geheimnis, Verlust bestätigter Arbeit oder vorgetäuschtem Aktionserfolg die Freigabe stoppen. Eine bestandene automatisierte Testreihe ersetzt diese Entscheidung nicht.
