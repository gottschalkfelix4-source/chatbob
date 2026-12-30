# Persönliche Aufgaben und Hinweise

## Vom Text zur Aufgabe

„Erinnere mich Montag um 8 Uhr an den Bericht“ öffnet eine einmalige Aufgabe. „Prüfe jeden Freitag, ob sich die Quelle geändert hat, und melde dich nur bei Änderungen“ öffnet eine periodische Prüfung. Die Quelle ist eine gespeicherte, dauerhaft verfügbare Chatbob-Datei. „Merk dir, dass ich montags frei habe“ führt zum persönlichen Gedächtnis. Ein transkribierter Text durchläuft bei der Übernahme in die Nachricht denselben Weg. Der Zeitplaner selbst arbeitet ohne Modell oder externe Suche. Für die Spracherkennung gelten die separat eingerichteten Sprachdienste.

Die Terminerkennung läuft lokal und schlägt einen bearbeitbaren Plan vor. **Aufgaben → Neue Aufgabe** öffnet denselben Dialog für die manuelle Eingabe.

| Formulierung | Bedeutung |
|---|---|
| Erinnere mich übermorgen um halb neun an den Termin | Einmalig um 08:30 Uhr in der gewählten Zeitzone |
| Könntest du mich bitte morgen Abend um halb acht New Yorker Zeit an den Bericht erinnern? | Einmalig um 19:30 Uhr. „Morgen“ richtet sich nach dem Kalender in New York. Die Zeitzone im Profil bleibt unverändert. |
| Erinnere mich am Freitag um achtzehn Uhr dreißig an den Abschluss | Kommender Freitag um 18:30 Uhr |
| Erinnere mich in einer Stunde und zwanzig Minuten an die Kontrolle | 80 Minuten ab jetzt |
| Erinnere mich in einem Monat um zehn nach neun an die Prüfung | Derselbe Kalendertag im nächsten Monat um 09:10 Uhr. Bei einem fehlenden Tag ist eine manuelle Angabe nötig. |
| Erinnere mich in einer halben Stunde an den Tee | 30 Minuten ab jetzt, auch beim Wechsel zur Sommerzeit |
| Erinnere mich jeden zweiten Dienstag um 9 Uhr an die Abrechnung | Alle zwei Wochen, beginnend am nächsten passenden Dienstag |
| Erinnere mich Montag bis Freitag ab 01.04.2027 bis einschließlich 30.06.2027 außer am 02.04.2027 und 06.04.2027 um 8 Uhr an den Bericht | Montag bis Freitag im genannten Zeitraum mit zwei ausgelassenen Tagen |
| Erinnere mich täglich außer samstags und sonntags um 9 Uhr an den Rundgang | Wöchentlich von Montag bis Freitag |
| Erinnere mich am Monatsende um 16 Uhr an die Abrechnung | Letzter Kalendertag, auch am 28. oder 29. Februar |
| Erinnere mich monatlich am 31. um 16 Uhr an die Abrechnung | Nur Monate mit einem 31. |
| Prüfe morgen um zehn Uhr, ob sich die Datei Kosten.xlsx geändert hat | Einmaliger Vergleich um 10 Uhr mit der beim Speichern bestätigten Fassung |
| Prüfe jeden Freitag, ob sich die Quelle geändert hat, und melde dich nur bei Änderungen | Wöchentlicher Vergleich mit dem sichtbaren Uhrzeitvorschlag 09:00 Uhr |
| Sag mir Bescheid, sobald sich diese Datei ändert | Nachricht bei einer neuen gespeicherten Version derselben Datei |
| Verschiebe die Erinnerung an den Bericht auf Freitag um halb zehn | Nächsten Termin am Freitag um 09:30 Uhr zur Prüfung anzeigen |
| Bearbeite meine Erinnerung an den Bericht | Vorhandene Aufgabe öffnen |

Prüfe den Vorschlag vor dem Speichern. Bei „werktags“ wählst du Montag bis Freitag oder Montag bis Samstag. Bei widersprüchlichen Angaben oder einer fehlenden Uhrzeit fragt der Dialog nach dem Beginn. Regionale Feiertage kennt der Zeitplaner nicht. Trage einzelne Ausnahmen unter **Ende, Ausnahmen und Zeitumstellung** als Kalendertage ein, beispielsweise `2027-05-01,2027-12-25`. Dort lässt sich auch festlegen, wie doppelte oder fehlende Ortszeiten behandelt werden. Ein verschobener Termin darf das gewählte Ende nicht überschreiten.

Die App erkennt ausgeschriebene deutsche Uhrzeiten, Tageszeiten, einige englische Varianten sowie explizite Zeitangaben wie „Berliner Zeit“, „Zürcher Zeit“, „New Yorker Zeit“, „UTC“ und `Europe/London`. „An den Flug nach London“ ändert die Zeitzone nicht. Kürzel wie „EST“, widersprüchliche Zonen und unbekannte Regionen hinter „Zeitzone“ erfordern eine manuelle Auswahl. Bei „um acht oder neun“ bleibt die Uhrzeit offen. Freie Formulierungen und regionale Ausdrücke sind nicht vollständig abgedeckt. Kontrolliere besonders Zeitzone, Berechnung ab jetzt und den ersten tatsächlichen Lauf.

Beim **Diktieren** bleibt der Satz zunächst im Eingabefeld. Im klassischen **Sprachchat** öffnet ein vollständig erkannter Auftrag die bearbeitbare Planung. Dabei beendet Chatbob den Mikrofonzugriff. Nach einem Abbruch aktivierst du die Aufnahme mit **Weiter zuhören**. Eine Änderung nach der Vorschau erfordert eine neue Vorschau. Die gehaltene Eingabetaste für die Vorschau speichert keinen Termin. Erst die gesonderte Auswahl von **Zeitplan speichern** bestätigt ihn.

Wenn du vom Sprachchat zur Tastatur wechselst, kann Chatbob für „Erinnere mich am nächsten Werktag um 9 Uhr an die Kostenkontrolle“ [Kosten.xlsx als Bezugsdatei vorschlagen](screens/selection/model-deadline-1440.png). Dafür muss die Datei noch geöffnet sein und allein unter **Aktueller Stand** stehen. Entfernst du diesen Bezug vor dem Schreiben oder planst du einen unabhängigen Termin, bleibt das Feld leer. Bei **Bezugsdatei (optional)** kannst du **Keine Datei** wählen. Prüfe den Dateinamen und die Version vor dem Speichern.

### Eine Datei beobachten

Im Chat kannst du die Datei anhängen oder im Editor öffnen. Nenne bei mehreren Dateien am besten den vollständigen Namen mit Endung. Fehlt ein eindeutiger Treffer, wählst du die Bezugsdatei selbst. Die Auswahl berücksichtigt das angemeldete Konto, das Nutzungsrecht, die Projektzuordnung und dauerhaft gespeicherte Dateien. Über **Weitere Dateien laden** erreichst du ältere Einträge. Bei einer Datei aus einer früheren Unterhaltung zeigt die Vorschau die aktuelle Version.

Für **Nur bei Dateiänderungen benachrichtigen** merkt sich Chatbob den beim Speichern bestätigten Inhalt. Die erste Prüfung erkennt bereits eine zwischenzeitliche Änderung. Eine einmalige Prüfung endet zum gewählten Termin auch bei unverändertem Inhalt. Im Verlauf steht dann **Unverändert**. Bei einer wiederholten Prüfung ist jeweils der letzte geprüfte Inhalt maßgeblich. Eine Rückkehr zum gleichen Inhalt zwischen zwei Prüfungen löst keine Nachricht aus. Auch ein manueller Vergleich aktualisiert diesen Stand.

**Bei neuer Dateiversion** reagiert auf die Revision. Entscheidend ist das Speichern einer neuen Fassung derselben Chatbob-Datei. Eine andere Datei mit gleichem Namen, eine lokale Änderung auf dem eigenen Rechner oder eine Website wird dadurch nicht beobachtet. Die Prüfung ruft keine Links ab und führt keine Anweisungen aus dem Dateiinhalt aus.

### Eine Markierung überwachen

1. Öffne eine dauerhaft gespeicherte Datei in Chatbob. Markiere zum Beispiel die Summe in **Planung!D5**.
2. Wähle **Aktionen zur Auswahl → Auswahl überwachen**. Alternativ kannst du im privaten Chat sagen oder schreiben „Prüfe jeden Freitag um neun Uhr, ob sich die markierte Zelle geändert hat. Melde dich nur bei Änderungen.“
3. Kontrolliere Datei, Markierung, Version, Termin und Empfänger in der **Vorschau**. Erst **Zeitplan speichern** richtet die Aufgabe ein. Ohne Änderungskriterium kannst du dir die Stelle auch einmalig zur Kontrolle vorlegen lassen.
4. Öffne den Hinweis über das Benachrichtigungszentrum. Der Aufgabenverlauf verlinkt den geprüften Stand und, soweit vorhanden, den letzten Vergleichsstand. Bei einer berechneten Summe zeigt **Rechenweg anzeigen** die beteiligten Zellen.

Die Position bleibt fest. Wird eine Zeile vor D5 eingefügt, prüft Chatbob weiterhin D5. Das gilt auch für Absatznummern und Zeichenpositionen. Kontrolliere die Auswahl nach einer Umstrukturierung. Unterstützt sind einzelne Zellen und zusammenhängende Bereiche bis 250 Zellen in XLSX, CSV und TSV, Textstellen in DOCX, TXT und Markdown sowie ausgewählte PowerPoint-Objekte, Notizen, Tabellenzellen und Diagrammwerte.

Bei einer markierten Zelle zählen Inhalt, Formel und berechnetes Ergebnis. Neue Farben oder Änderungen außerhalb der Auswahl lösen allein keine Meldung aus. Ein geänderter Einzelpreis kann die überwachte Summe verändern. Verglichen werden gespeicherte Stände. Zwischenzeitliche Änderungen, die vor dem nächsten Lauf wieder rückgängig gemacht werden, können unbemerkt bleiben. Für geprüfte Berechnungsergebnisse muss Chatbob die Formel selbst auswerten können.

Wird die Stelle unlesbar oder das Nutzungsrecht entzogen, stoppt die Aufgabe. Frühere Hinweise und Läufe geben dann keine gesperrten Dateiverweise mehr aus.

Bei einer [Wiederherstellung](UPGRADE-CHECKS.md) gleicht Chatbob für die geprüften Dateistände auch die Prüfsumme und den Erstellungszeitpunkt ab. So kann ein älterer Hinweis zu v2 nicht auf eine später entstandene, andere v2 verweisen. Fehlt der Nachweis, etwa bei einer älteren Sicherungsrichtlinie, entfernt Chatbob den betroffenen Verweis. Bei einem fehlenden Vergleichsstand pausiert die Überwachung. Prüfe die wiederhergestellte Stelle und setze die Aufgabe bewusst fort.

### Einen Termin verschieben oder bearbeiten

Wähle **Verschieben** auf der Bestätigungskarte oder im Aufgabenmenü. Die Vorschau zeigt den bisherigen und den gewünschten Termin mit Zeitzone, bei einer Serie auch den nächsten regulären Termin. **Termin verschieben** bestätigt nur die ausgewählte Ausführung. Ein vorgezogener Termin wird am ursprünglichen Tag nicht nochmals zugestellt. Für ein anderes Serienmuster oder einen Wechsel über den nächsten regulären Termin hinweg verwende **Bearbeiten**.

„Um 15 Minuten“ verschiebt den vorhandenen Termin um 15 Minuten. „In 15 Minuten“ zählt ab jetzt. Bei „auf morgen“ bleibt die örtliche Uhrzeit der Aufgabe erhalten. Die Schnelltaste **1 Tag später** verwendet den nächsten Kalendertag in derselben Zone. Ausnahmen, Ende und Zeitumstellung gelten weiterhin. Wiederholt sich eine Ortszeit, wähle das erste oder zweite Vorkommen. Fehlt sie, gib eine andere Uhrzeit an.

Mehrere passende Titel erfordern eine Auswahl. Prüfe dabei Termin, Projekt und gegebenenfalls Dateinamen. Eine Umbenennung erhält den verschobenen Termin und den Vergleichsstand derselben Datei. Eine pausierte Aufgabe bleibt bei der Bearbeitung pausiert. Falls jemand dieselbe Aufgabe in einer zweiten Sitzung ändert, kannst du deine Eingaben noch lesen. **Änderungen verwerfen und aktuellen Stand laden** holt bewusst die neuere Fassung. Bei einer geänderten Datei wird die alte Vorschau ungültig.

### Sprachprüfung

```powershell
.\node_modules\.bin\vitest.cmd run web/taskSchedule.test.ts web/taskIntent.test.ts
.\node_modules\.bin\playwright.cmd test --config tests/reminders/config.ts --reporter=list
.\node_modules\.bin\playwright.cmd test --config tests/voice_tasks/config.ts --reporter=list
uv run --offline --frozen python -m pytest -q tests/test_tasks.py tests/test_task_calendar.py tests/test_task_projects.py tests/test_task_recovery.py tests/test_task_changes.py
```

Die [isolierten Browserprüfungen](../tests/reminders/spoken.spec.ts) verwenden zwei temporäre Konten, eine virtuelle Tonquelle und feste Antworten der Spracherkennung auf dem eigenen Rechner. Sie benötigen die Ports 18460 bis 18462. Die Systemzeit bleibt unverändert. Der Test verschiebt ausschließlich die Browseruhr. Modellkatalog und Kontorechte werden für die beiden Negativfälle in der Browserantwort eingeschränkt.

Der Sprachablauf in den vier Erinnerungsfällen enthielt ein Diktat und vier Sätze im Sprachchat. Fünf einzelne Transkriptionen lösten genau eine ausdrücklich bestätigte Aufgabe aus. Die Prüfung verzeichnete keine Modellanfrage für einen Antworttext und keine Sprachausgabe. Am 28. März 2031 um 19:30 Uhr in New York lag der Termin bei 23:30 Uhr UTC. Die Vorschau für diesen Auftrag bestand den Axe-Test. Die fehlende Stunde in Berlin am 30. März und die doppelte Stunde am 26. Oktober erforderten jeweils eine Entscheidung. Ein weiterer Test prüfte im 375 Pixel breiten Fenster die manuelle Terminplanung bei leerem Modellkatalog.

Die [zusätzlichen Aufgaben- und Mikrofontests](../tests/voice_tasks/config.ts) bauen die Oberfläche in einem eigenen Ordner unter `.local/voice-tasks` und belegen die lokalen Ports 18474 und 18475. Sie prüfen unter anderem zwei angehängte Dateien, einen vorgezogenen Termin, eine Umbenennung, eine neue Dateiversion, veraltete Vorschauen und zwei Sitzungen desselben Kontos. Ergebnisse und Messgrenzen stehen im [Sprachprotokoll](VOICE-CHECKS.md).

Der Beginn ist die Untergrenze des Zeitplans. Die Vorschau zeigt die tatsächlichen nächsten Läufe mit Wochentag und Zeitversatz zur Weltzeit. Bei **Monatstag → Wie am Startdatum** gilt der Kalendertag des Beginns. Das bleibt für bereits gespeicherte Pläne unverändert. Ein Datum ohne Jahreszahl bedeutet das nächste passende Datum, ein Enddatum ohne Uhrzeit schließt den ganzen Tag bis 23:59 Uhr ein. Komplexere Formulierungen wie der dritte Werktag jedes Monats erfordern eine manuelle Auswahl einzelner Termine.

Die Vorschau nennt das Konto, die Quelle mit Version, die Zeitzone, den Rhythmus, bis zu fünf Termine, den Kanal und die konfigurierten Kosten je Zustellung. Ein verschlüsselter Nachweis bindet die Vorschau fünf Minuten an Sitzung, Auftrag, Fassung, Quelle und Zustellziel. Die Bestätigungskarte erscheint nach dem Datenbankeintrag. Änderungen erzeugen eine neue Fassung. Der Verlauf zeigt die jüngsten 25 Fassungen und 50 Ausführungen. Ein Klick im Benachrichtigungszentrum markiert die Nachricht als gelesen und zeigt den zugehörigen Lauf. Ist die Dateiberechtigung entfallen, verschwinden Dateiverweis und bisheriger Meldungstext.

## Persönliche Projektaufgaben

Über **Projekte → Projekt aufklappen → Aufgaben → Projektaufgabe** eine Erinnerung für dich anlegen. Unter **Aufgaben → Neue Aufgabe** kannst du ebenfalls ein Projekt auswählen. Verwende für die Zuordnung ein aktives Projekt mit Nutzungsrecht. Im gemeinsamen Projekt sehen auch Eigentümer und andere Mitglieder jeweils nur ihre eigenen Aufgaben. Der Projektbereich zeigt anstehende Termine, Bearbeitung und Verlauf. Das Benachrichtigungszentrum und die globale Suche berücksichtigen die Zuordnung.

Die Vorschau nennt Eigentümer, Projekt, optional die aktuelle Dateiversion und den Zustellweg. Als Bezugsdatei stehen dauerhaft verfügbare, nutzbare Dateien desselben Projekts zur Wahl. Die Zuordnung bleibt nach dem Speichern fest. Für ein anderes Projekt oder einen privaten Termin eine neue Aufgabe anlegen. Bereits bestehende private Aufgaben und ihre Hinweise bleiben privat, selbst wenn ihre Bezugsdatei zu einem Projekt gehört.

Bei Ablauf, Archivierung oder Entzug der Nutzungsrechte verschwinden die zugeordneten Aufgaben und Hinweise aus Listen, Suche und Export. Ein bereits geöffneter Hinweis wird beim Anklicken erneut geprüft. Dasselbe gilt, wenn die Datei das Projekt verlässt. Bei der nächsten fälligen Ausführung stoppt die betroffene Aufgabe. Eine ausstehende externe Zustellung prüft die Rechte erneut unmittelbar vor der Übergabe. Nach dem Wechsel auf **Nur lokal** ist eine externe Zustellung ebenfalls gesperrt. Bereits übergebene Nachrichten können nicht zurückgerufen werden.

## Ausführung

- Der Server prüft jede Sekunde fällige Aufgaben. Der Browser darf geschlossen sein. Zeitangaben werden als Ortszeit mit IANA-Zeitzone gespeichert. Bei doppelt vorhandenen oder fehlenden Uhrzeiten kann man erste oder zweite Uhrzeit, Überspringen oder Verschieben wählen. Bei neuen oder bearbeiteten Wiederholungen und beim Fortsetzen prüft der Server neben den fünf Vorschauterminen anstehende Zeitumstellungen für bis zu 370 Kalendertage ab dem späteren Zeitpunkt von Beginn und jetzt. Bei einem tatsächlich betroffenen Termin fragt der Dialog nach der fehlenden Entscheidung. Ausnahmen bleiben ausgeschlossen. Verschobene und reguläre Uhrzeiten werden chronologisch sortiert. Fallen sie auf denselben Zeitpunkt, läuft die Aufgabe nur einmal. Liegt ein ungelöster Fall außerhalb der Vorschau oder stammt er aus einem alten Plan, wird der vorherige eindeutige Lauf noch ausgewertet. Anschließend pausiert die Aufgabe und nennt die erforderliche Auswahl. Ein monatlicher Termin am 31. entfällt in kürzeren Monaten.
- Nach einer Unterbrechung wird standardmäßig einmal nachgeholt. „Überspringen“ vermerkt über 60 Sekunden verspätete Läufe ohne Meldung. Der nächste Termin folgt wieder dem ursprünglichen Rhythmus. „Jetzt ausführen“ ist ein separater manueller Lauf. Verschieben oder Schlummern ändert den nächsten Termin innerhalb von Endzeit und erlaubten Kalendertagen. Die Ortszeit der Aufgabe ist maßgeblich. Auch Nachholen und verspätete externe Übergaben auf ausgeschlossenen Tagen werden unterbunden. Bei einem mehr als 60 Sekunden verspäteten Lauf gilt zusätzlich das eingetragene Ende. Ein übersprungener Vergleich ändert den gemerkten Dateistand nicht. Das Fortsetzen einer pausierten Aufgabe setzt beim nächsten zukünftigen Termin an.
- Eine SQLite-Schreibtransaktion legt je Aufgabe und Fälligkeit höchstens einen Lauf, die interne Nachricht und gegebenenfalls den Versandauftrag an. Parallele Arbeiter verwenden denselben Primärschlüssel. Ein unterbrochener Versand bleibt nach zwei Minuten als unklar vermerkt. Es gibt keine automatische Wiederholung. Eine manuelle externe Ausführung erfordert eine erneute Bestätigung.
- Bei älteren Aufgaben ohne gespeicherten Vergleichswert ermittelt der erste Lauf den Ausgangsstand. Für neue Aufgaben ist er schon beim Speichern bekannt. „Bei neuer Dateiversion“ erkennt gespeicherte Revisionen an Datei und Versionsnummer und wertet sie nur einmal aus. Mehrere Änderungen bis zur nächsten Prüfung werden zusammengefasst. Änderungen vor Beginn, an Ausnahmetagen und während einer Pause werden bei diesem Auslöser übergangen. Aufgaben können keine späteren Werkzeugaktionen freigeben. Beliebige externe Webhooks und Empfängerlisten werden nicht angenommen.

## Benachrichtigungszentrum und Kontowechsel

Die Glocke zählt alle ungelesenen Hinweise des angemeldeten Kontos. Die Liste lädt je 25 Einträge mit **Ältere** und **Neuere**. **Nur ungelesene** schränkt die Liste ein. Über das Briefsymbol lassen sich einzelne Hinweise erneut als ungelesen markieren. **Alle als gelesen markieren** erfasst auch ältere Seiten.

Beim Öffnen einer Meldung wird der zugehörige Lauf gezielt geladen, auch wenn er außerhalb der jüngsten 50 Läufe liegt. Vor dem Öffnen einer Bezugsdatei prüft Chatbob erneut die aktuelle Freigabe. Die Weboberfläche bindet die Abrufe und Aktionen an das Konto, für das sie geöffnet wurden. Bereits gestartete Aktionen eines vorherigen Kontos können daher nach einer erneuten Anmeldung keine Benachrichtigungen für das neue Konto als gelesen markieren.

## Optionale E-Mail und Web Push

Standardmäßig bleiben Nachrichten im eigenen Konto. Unter **Aufgaben → Zustellwege → Zustellung verwalten** kann die Administration weitere Kanäle freischalten. Eine neue oder geänderte Konfiguration muss ausdrücklich gespeichert werden. Bei einem Wechsel des Dienstes, der Identität oder der Preisangabe müssen betroffene Konten ihre Verbindung neu bestätigen. Beim Abschalten von Push werden der Signaturschlüssel und die Kanalbindungen gelöscht. Das muss vor dem Löschen des zugeordneten administrativen Kontos erfolgen.

- Für E-Mail wird eine freigegebene gemeinsame Serververbindung mit dem vollständigen URL eines [Resend-kompatiblen Versandendpunkts](https://resend.com/docs/api-reference/emails/send-email) und einer dort verifizierten Absenderadresse benötigt. Die Verbindung muss für die gewünschten Konten nutzbar sein. „Testcode anfordern“ schickt nach Bestätigung einen achtstelligen Code ausschließlich an die aktuelle Kontoadresse. Gültigkeit zehn Minuten, maximal fünf Fehlversuche, höchstens eine Testanforderung pro Kanal und Minute. Eine Einladung zur Einrichtung eines Kanals sendet die Anwendung nicht automatisch. Die bewusste Bindung einer E-Mail-Adresse bleibt bei Abmeldung erhalten.
- Web Push benötigt einen sicheren Browserkontext und die Benachrichtigungsberechtigung. Der Knopf zur Einrichtung registriert einen separaten Service Worker ohne Anwendungscache und fordert ein [Push-Abonnement](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe) an. Die Anwendung unterstützt Endpunkte der konfigurierten Hostliste für Google, Mozilla, Apple und Windows unter HTTPS. Der Dienst erhält die eingestellte öffentliche Kontaktadresse zur Serveridentifikation gemäß [VAPID](https://datatracker.ietf.org/doc/html/rfc8292). Die Nachricht enthält nur Zweck, Kennung und einmaligen Nachweis. Die Implementierung verwendet [http-ece](https://pypi.org/project/http-ece/) nach [RFC 8291](https://datatracker.ietf.org/doc/html/rfc8291). Empfang und Sitzung müssen zum Konto passen. Bei Abmeldung wird die Verbindung der Sitzung gelöscht. Der Browser prüft bei der Freigabe und unmittelbar vor der Anzeige die aktuelle Kanalbindung. Bei einer Abmeldung während der Anzeige schließt er einen inzwischen ungültigen Hinweis wieder. Ein verspäteter Hinweis eines anderen Kontos wird abgewiesen.
- Für jeden Versand werden Konto, Berechtigungen, Auftrag, Ziel, aktuelle Dateifreigabe und Kostenlimit unmittelbar bei der Übergabe erneut geprüft. Bei unbekanntem Preis und hartem Kostenlimit bleibt der externe Versand gesperrt. Während der Übergabe reserviert der Auftrag einen parallelen Platz. Die Freigabe erfolgt auch bei einer unklaren Antwort. Der hinterlegte Betrag bleibt dann als Schätzung gebucht. Änderungen von Aufgaben sowie entfernte Ziele machen wartende Zustellungen ungültig. Es gibt keinen Ersatzempfänger.
- Eine erfolgreiche Dienstantwort belegt die Übergabe. Nur eine erfolgreiche Anzeige mit Rückmeldung aus der angemeldeten Browsersitzung belegt die Anzeige auf dem Gerät. Eine E-Mail-Bestätigung durch einen Versanddienst belegt weder Eingang noch Lesen. Bei unklarer Antwort den Status beim Dienst prüfen, bevor man einen weiteren Lauf anstößt.

## Prüfung und Grenzen

Die automatisierten Tests verwenden temporäre Datenbanken, kontrollierte lokale HTTP-Gegenstellen und emulierte Versandantworten. Das Testprogramm für Push prüft die Interoperabilität mit einem synthetischen Geräteschlüssel, die Signatur, die neutrale Nutzlast, den Kontowechsel sowie die einmalige Anzeigebestätigung. Ein echter Push-Dienst, ein Smartphone im Sperrzustand und externe E-Mail-Zustellung wurden hier nicht verwendet.

- Prüfen des Zeitplaners und seiner Datenbankzustände mit **uv run python -m pytest -q tests/test_tasks.py tests/test_personal.py**. T19 und T20 decken geschlossenen Browser, Neustart, konkurrierende Arbeiter, Zeitumstellung, Rechteentzug und Datenschutz ab.
- Prüfen der Zeiterkennung mit **npx vitest run web/taskSchedule.test.ts**.
- Nach **npx vite build --outDir .local/research-ui/dist** startet **npx playwright test --config tests/test_research_ui.config.ts --grep T19** einen isolierten Server an 127.0.0.1 auf Port 18183. Die beiden Ansichten mit 1440 und 360 Pixeln prüfen Vorschau, Speicherung, Pause, Fortsetzen, manuellen Lauf, Verlauf, Kontowechsel und einen neuen Entwurf ohne Modell. Kein Versand an ein externes Ziel.

### Lokale Abnahme für T06, T19 und T20

Die isolierte Browserinstanz verwendet Port 18448. Das Arbeitsverzeichnis des Browserlaufs hält Testbilder und Berichte getrennt von anderen Tests. Die Konfiguration führt auch die vorhandenen Desktop- und Mobilfälle aus. Weitere Szenarien prüfen 107 Benachrichtigungen, ältere Läufe, Kontowechsel, Ausnahme- und Zeitumstellungsregeln sowie die Anzeige eines simulierten Push-Hinweises vor und während eines Kontowechsels. Der Worker-Test simuliert die Browser-Schnittstellen und benötigt keine Betriebssystemfreigaben.

~~~powershell
uv run --offline --frozen python -B -m pytest -q tests/test_tasks.py tests/test_task_calendar.py tests/test_task_recovery.py tests/test_task_projects.py tests/events/test_ingress.py
.\node_modules\.bin\vitest.cmd run web/taskSchedule.test.ts
.\node_modules\.bin\vite.cmd build --outDir .local/tasks-ui/dist
Push-Location .local/tasks-ui
try {
    ..\..\node_modules\.bin\playwright.cmd test --config ../../tests/taskflows/playwright.config.ts
} finally {
    Pop-Location
}
~~~
