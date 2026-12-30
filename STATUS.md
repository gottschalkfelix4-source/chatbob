# Chatbob · Arbeitsstand

## 0.9.1

- **Browser auf Unraid** startet auch dann, wenn Linux im netzlosen Container die leere Steuerdatei `bonding_masters` und das inaktive IPIP-Gerät `tunl0` anlegt. Der Selbsttest prüft Gerätetyp, Verknüpfung, Status und Routen. Zusätzliche Netzwerkkarten verhindern weiterhin den Start.
- **Isolation** bleibt unverändert. Chromium läuft mit Sandbox, gesperrten Internet-Sockets und einem eigenen flüchtigen Profil je Sitzung. Zwei Anmeldungen, ein weiterer Tab und der Widerruf einer Freigabe wurden auf Unraid mit Testkonten geprüft.
- **[Update auf Unraid](docs/UNRAID.md#update-auf-091)** für Web, Office und den optionalen Browser. Die Datenbank bleibt bei Schema 3. Wer den Browser bereits mit 0.9.0 eingerichtet hat, kann das vorhandene Seccomp-Profil weiterverwenden.

## 0.9.0

- **[Interaktiver Browser](docs/BROWSER.md)** unter Entdecken. Jede Sitzung bekommt ein leeres Profil. Freigegebene HTTPS-Seiten lassen sich mit Tastatur und Maus bedienen. Die Zieladresse und einmalige Freigaben bleiben außerhalb des Seitenbildes sichtbar. Passwörter bleiben im Eingabefeld verdeckt. Für Weiterleitungen, Seitenabrufe und Formularversand entscheidest du einzeln.
- **[Unraid-Update](docs/UNRAID.md#update-auf-091)** für Web und Office. Für die interaktive Anmeldung kommt ein eigener, netzloser Browser-Container mit Sandbox hinzu. Bisher freigegebene Domains bleiben auf Lesen beschränkt. Ein Zugriff über HTTPS oder eine lokale Verbindung ist erforderlich.

- **Office** unterstützt Gestaltung für eine einzelne Markierung, etwa einen Satz in Word, einen Excel-Bereich oder ein Textfeld in PowerPoint. Der Vergleich zeigt den gewählten Bereich. Wiederholt die KI unveränderten Text neben einer Korrektur, bleibt dessen ursprüngliche Formatierung erhalten.
- **Excel** zeigt den Rechenweg über mehrere Blätter und Versionen. Bei neuen Diagrammen bleibt die gewünschte Ausrichtung als Balken oder Säulen auch beim Anfügen von Zeilen erhalten. [Bedingte Formatierung](docs/DOCUMENT-CHECKS.md#excel-regel-für-einen-schwellenwert) lässt sich manuell oder im Chat anlegen. Die gespeicherte Regel reagiert in Excel weiter auf geänderte Werte.
- **Gezielte Bearbeitung** beschränkt den übergebenen Inhalt aus der aktuellen Datei auf die ausgewählten Zellen, die Textstelle, den Absatz oder das Folienobjekt. Der übrige freigegebene Chatverlauf kann bereits Dateiinhalte enthalten.
- **Aufgaben** können [eine ausgewählte Stelle überwachen](docs/TASKS.md#eine-markierung-überwachen). Ein Hinweis öffnet die geprüfte Fassung, auch wenn seitdem weitergearbeitet wurde. Bei der [Rücksicherung](docs/UPGRADE-CHECKS.md) verhindern Zeitstempel und Prüfsumme, dass ein Verweis eine andere Fassung mit derselben Nummer öffnet. Ist der Vergleichsstand unklar, pausiert die Überwachung.
- **Lokales Textmodell** ergänzt die Windows-Vorschau auf Wunsch mit [Qwen3 4B über Ollama](docs/LOKALES-MODELL.md). Die erste Freigabe gilt nur für das einrichtende Konto. Im Test bestätigte die Berechnung neben der Modellantwort den Preisanstieg von 150 auf 165 € bei vier Stück.
- **Lokale Sprache** lässt sich in der Verwaltung über eine eigene Vorlage einrichten. Die Hörprobe vergleicht den Satz von eSpeak NG mit dem erkannten Wortlaut. Zusätzlich zu Vosk steht über `-MitWhisper` eine zweite lokale Erkennung bereit. Im [Vergleich mit 27 synthetischen Aufnahmen](docs/VOICE-CHECKS.md#vergleich-der-lokalen-erkennung) erkannte Whisper 26 und Vosk 19 Sätze vollständig. Bereits belegte Dienstplätze bleiben unverändert.
- **Sprachchat** kann nach jedem Satz pausieren. Unter [Einstellungen → Sprache](docs/VOICE.md#den-erkannten-text-vor-dem-senden-prüfen) aktivierst du die Korrektur vor dem Versand. Weicht das Änderungsziel in derselben Datei von deiner Auswahl ab, pausiert die Aufnahme auch ohne diese Einstellung. Ein Wechsel der Markierung macht einen ausstehenden Sprachtext ungültig. Auch Firefox erkennt eine Pause bei ausbleibendem Eingangskanal.
- **Freigabe zum Ansehen** öffnet die Tabelle ohne Bearbeitungsentwurf. Die Ansicht blendet das Anhängen an den Chat und die Tabellenanalyse aus, wenn die Freigabe zum Verwenden fehlt. Der [Zwei-Konten-Test mit Qwen3 und Whisper](docs/WORKDAY.md#die-kurze-frage-und-ein-zweites-konto) prüft auch den Widerruf bei geöffneter Datei.
- **Vorschau unter Windows** startet über [Vorschau-Chatbob.ps1](Vorschau-Chatbob.ps1) auf Port 8188. Die vorhandene Installation behält ihre Daten und Portbindung.
- **Entwürfe** zeigen „Entwurf gesichert“ erst nach der Zustimmung des Servers zur aktuellen Eingabe. [Wiederherstellung nach einer verlorenen Antwort](docs/DOCUMENT-CHECKS.md#entwurf-beim-tippen-und-verbindungsausfälle) und Eingaben mit führenden und abschließenden Leerzeichen wurden in drei Browsern geprüft.
- **Bedienung** · [Orca und Firefox](docs/ACCESSIBILITY.md#anmeldung-und-browser-mit-orca) lesen das Passwortfeld und die Schaltfläche zum Einblenden getrennt vor. Der Arbeitsbereich lädt erst nach der Anmeldung. Verlinkte Quellen behalten beim Einblenden der Antwort den Tastaturfokus. Nach einem abgelehnten Chatabruf bleibt die Navigation während des nächsten Versuchs bedienbar. [Excel ohne Modell ausprobieren](docs/START.md#excel-ohne-modell-ausprobieren)
- **Betrieb** bleibt bei Schema 3. Web und Office zusammen auf 0.9.0 aktualisieren. Die [Anleitung](docs/UNRAID.md) erklärt Sicherung, Rückweg und den optionalen Browser.

Die [Abnahme](docs/ABNAHME.md) und die [aktuellen Bildschirmbilder](docs/BILDER.md) dokumentieren die getesteten Abläufe. Der [Excel-Test](docs/WORKDAY.md#mit-einem-eigenen-lokalen-modell-prüfen) lief lokal auf der CPU. Bei beiden synthetisch gesprochenen Fragen mussten einzelne Wörter oder Zahlen vor der Bestätigung korrigiert werden. Die Prüfung mit echten Mikrofonen steht aus.

## 0.8.1

- **Office-Folgeaufträge** wie „Mach die Formatierung schön“ beziehen sich im Einzelchat auf die zuletzt gespeicherte Excel-, Word- oder PowerPoint-Datei, wenn das Ziel eindeutig ist. Auch nach dem Schließen der Vorschau kannst du weiterarbeiten.
- **Sieben Designs** stehen für die gesamte Datei zur Verfügung. Bei einem reinen Gestaltungsauftrag wählt das Modell nur das Farbschema. Chatbob erzeugt die Formatierung lokal und prüft das Ergebnis. Bei kombinierten Aufträgen kannst du Gestaltung und Inhalt getrennt übernehmen.
- **Große Excel-Dateien** liefern dem Modell bei einer Suche nach einem Datensatz zusammengehörige Zellen und Spaltenüberschriften. Eine explizite Auswahl bleibt begrenzt.
- **Update** · Beide Container auf 0.8.1 aktualisieren. Die Datenbank bleibt bei Schema 3. Speichere offene Entwürfe vor dem Update und lade die Oberfläche danach neu.

## 0.8.0

- **Chat** zeigt auch die letzten Textstücke vor einer längeren Modellpause. Nach einem Verbindungsabbruch kann ein verspäteter Abruf des Verlaufs eine inzwischen weitergeschriebene Antwort nicht mehr zurücksetzen.
- **Excel** berechnet Menge × Einzelpreis, Gesamtsumme und auf Wunsch ein separates Berichtsblatt. In der Vorschau kannst du den Zellbezügen folgen, Werte als Block einfügen und Änderungen an einer Summe nachvollziehen. Beim Ergänzen passender Positionen wachsen Formeln und Diagramm mit.
- **Recherche** verbindet Aussagen mit den zugehörigen Textstellen. Fehlende Zahlen oder abweichende Daten sind markiert. Du kannst eine Originalseite nach Bestätigung erneut prüfen. Bei eigenen Dokumenten bleibt die verwendete Fassung sichtbar, solange du darauf zugreifen darfst.
- **Sprachchat und Aufgaben** verstehen Terminänderungen und können eine Dateiprüfung ab dem Speichern vorbereiten. Prüfe Zeit, Datei und Empfänger vor dem Bestätigen. Der Mikrofonzugriff endet bei Rückfragen zu Aufgaben und Erinnerungen sowie nach angekündigtem Zeitablauf.
- **Modelle** zeigen getrennte Angaben für Kontext, Eingabe und Ausgabe. Chatbob nutzt das passende Ausgabefeld und erklärt, welche Werte vom Anbieter, aus Tests oder aus eigenen Einstellungen stammen. Ein Wechsel des Schlüssels behält bestehende Zugriffsbeschränkungen bei.

Vorschau für Linux amd64. Das Datenbankschema bleibt auf Version 3. Sichere Daten und Tresorschlüssel vor dem Update. Web und Office gemeinsam aktualisieren. Die Quellenprüfung markiert Text- und Zahlentreffer. Den Inhalt beurteilst du am Original.

## 0.7.1

Erstes Paket der 0.7-Reihe. Der frühere Tag v0.7.0 bleibt als Ausgangsstand erhalten. Zwei im Linux-Browser abweichende Wortgrenzen im Test verhinderten dort die Paketveröffentlichung. Der [angepasste Bürotest](tests/liveoffice/flows.spec.ts) prüft in Word und PowerPoint vor und nach dem automatischen Speichern dieselbe Cursorposition. Alle unten beschriebenen Neuerungen sind in 0.7.1 enthalten.

## 0.7.0

Der [Abnahmebericht](docs/ABNAHME.md) und die [Arbeitsliste zum Masterprompt](docs/PLAN.md) zeigen die geprüften Abläufe und die verbleibenden Praxistests.

- Hochgeladene Anhänge bleiben im Chat. Erst ein Klick öffnet die Datei. Die Live-Ansicht für KI-Entwürfe lässt sich separat steuern. Die Eingabe, der Regler für den Denkaufwand und die Werkzeugmenüs reagieren auf Maus, Tastatur und Touch.
- Während des Antwortens bleibt die Statuszeile beim Wechsel zwischen Denken, Suche, Schreiben und Dateivorschau stabil. Die Vorschau formatiert auch schrittweise eintreffende Wörter und Tabellen. Bei Abbruch und Kopieren bleibt der tatsächliche Text erhalten.
- Chatbob bindet Rückfragen an die zuletzt verwendete Datei. Markierte Texte und Zellen, auch leere Bereiche, lassen sich gezielt ändern. Bei konkurrierenden Entwürfen ist ein Abgleich pro Konflikt möglich.
- In PowerPoint sind einzelne Tabellenzellen, Layouts, die Folienreihenfolge und einfache Diagrammwerte bearbeitbar. Geprüft wurden Änderungen über das echte Modell, erneut gelesene Präsentationen sowie die eingebetteten Excel-Werte. Die mobilen und breiten Browserfälle decken auch die Präsentationssteuerung ab.
- Bibliothek und Projekte zeigen Ordner, Tags, Favoriten, Abhängigkeiten und Suchtreffer im erlaubten Bereich. Beim Verschieben sind Anweisungen und die Anzahl berechtigter Konten sichtbar. Eigene Fragen können einzeln in eine bereinigte Kopie übernommen werden. Die Vorschau für Empfänger und Rechte gilt genau für die geprüfte Freigabe.
- Excel-Folgeaufträge können zusätzliche Zeilen mit passender Diagrammerweiterung anlegen. Eindeutige Fragen nach einer Summe prüft der Server für die ganze Spalte oder den markierten Bereich. Die Antwort verlinkt auf die betreffende Dateiversion.
- Der Sprachchat unterstützt Gerätewechsel während der Nutzung. Für eigene Erinnerungen gibt es eine Vorschau. Projektaufgaben berücksichtigen nachträglich entzogene Freigaben.
- Modellprüfung und Freigabe berücksichtigen den Stand der Verbindung. Bei fehlenden Preisen oder erschöpftem Budget bleibt die Nachricht für einen anderen zulässigen Weg erhalten.
- Recherche lässt sich mit einem überprüfbaren Plan fortsetzen. Assistenten, Konnektoren, Datenanalysen und Medienansichten haben eigene Prüfanleitungen.
- Chat, Sprache, semantische Suche sowie Excel-, Word- und PowerPoint-Änderungen wurden mit synthetischen Beispielen und einem echten OpenAI-kompatiblen Anbieter geprüft. Ein zweiter unabhängiger Anbieter und echte Mobilgeräte bleiben gesonderte Praxistests.

## 0.6.1

- Der klassische Sprachchat öffnet die Fokusansicht direkt. Die Kugel reagiert auf die Aufnahme und die Wiedergabe. Bei Dateioperationen bleiben die Arbeitsfläche und die Freigabe sichtbar.
- Die persönliche Automatik erkennt zusätzlich Vorlieben in längeren Nachrichten und abgeschickten Sprachbeiträgen. Sie nutzt feste deutsche und englische Sprachmuster. Eine Korrektur im Konfliktfall verlangt weiterhin eine Bestätigung.
- Das Update ändert keine Kontoeinstellungen. Die Aktivierung erfolgt pro Konto. Bestehende Gespräche werden nicht nachträglich ausgewertet.

## 0.6.0

- **Sprache und Dokumente (§ 09).** Im klassischen Sprachchat zeigt die Fokusansicht Untertitel, Sitzungsverlauf und Kontext. Eine Frage oder Antwort führt zum passenden Beitrag im Chat. „Erhöhe die markierte Zelle um zehn Prozent“ erzeugt einen prüfbaren Vorschlag. Bei einem Wechsel der Markierung während der Erkennung wird die Eingabe verworfen. [Sprachchat](docs/VOICE.md)
- **Gedächtnis (§ 10).** Chatbob ordnet direkte Wünsche zum Merken, Ändern und Vergessen lokal zu. Bei mehreren Treffern wählst du den Eintrag aus. Erst die Bestätigung ändert den gespeicherten Stand. [Ablauf und Grenzen](docs/MEMORY-CHECKS.md)
- **Aufgaben (§ 11).** Zeitangaben wie „übermorgen um halb neun“, Wochentagsbereiche, Monatsende, feste Monatstage und Ausnahmen lassen sich vor der Bestätigung prüfen. Die nächsten Termine enthalten den lokalen Zeitversatz. [Beispiele](docs/TASKS.md)

## 0.5.1

- **Excel im Chat weiterbearbeiten.** Änderungswünsche verwenden die gespeicherte Arbeitsmappe. Chatbob zeigt das Ziel vor dem Senden an. Bei einer eindeutigen Tabelle können weitere Datensätze, fehlende Werte und eine neue Spalte rechts ergänzt werden. [Bedienung und Grenzen](docs/DOCUMENT-CHECKS.md#in-derselben-excel-datei-weiterarbeiten)
- **Geprüft mit AI Router.** Eine neu erstellte Materialliste erhielt in Version 2 eine geänderte Papiermenge und in Version 3 zwei weitere Artikel. Alle drei XLSX-Versionen ließen sich erneut öffnen. Die erste Version blieb bytegleich.

## 0.5.0

- **Entwürfe prüfen (§ 08.2).** Einzelne KI-Vorschläge auswählen, korrigieren, zurücknehmen und wiederholen. Die Vorschau trennt direkte Änderungen von neu berechneten Werten. Beim Füllen einer Excel-Vorlage bleibt jede Zeile zusammen. Bei einer geänderten Formel prüft der Server zusätzlich die vorgeschlagenen Änderungen an ihren Eingaben.
- **Speichern und nachfragen.** Die Auswahl lässt sich in dauerhaften Dateien wieder öffnen. Bei einem Konflikt mit einer zweiten Sitzung wird die Übernahme gestoppt. „Neu anfragen“ verwirft nach Bestätigung den Vorschlag und legt die gespeicherte Version für eine neue Anfrage in den Chat.
- **Versionsvergleich.** Zwei gespeicherte Stände schreibgeschützt vergleichen, einschließlich Zellformeln, Ergebnissen, Texten, Folienobjekten und Notizen. [Anleitung und Grenzen](docs/DOCUMENT-CHECKS.md#änderungen-prüfen-und-versionen-vergleichen)
- **Geprüft.** Bei einer Teilübernahme in Kosten.xlsx stieg der Bericht durch die Änderung von C3 auf 3.360 €. Im separaten Anbietertest mit fiktiven Daten wurden zwei von zehn Zeilen übernommen und ein Wert korrigiert. Die erste Version blieb bytegleich.

## 0.4.0

- **Live-Ansicht für Dateien.** Rechts neben dem Chat erscheinen Tabellen, Absätze und Folien während der Erstellung. Bei mehreren Formaten öffnet sich anschließend die gewählte Ausgabe. Auf schmalen Bildschirmen kannst du zwischen Chat und Datei wechseln.
- **Änderungen nachvollziehen.** Bei vorhandenen Dateien zeigt der Entwurf geprüfte Änderungen mit Ziel, altem und neuem Wert. Der Editor übernimmt nach Abschluss. Wer den Vorschlag annimmt und speichert, erstellt eine neue Version. Ein paralleler Versionswechsel beendet die laufende Bearbeitung.
- **Grenzen.** Während der Ausgabe ist die Ansicht schreibgeschützt. Anzahl und Zeitpunkt der Zwischenstände hängen vom Modell und der Übertragung ab. [Bedienung und Tests](docs/DOCUMENT-CHECKS.md#dateien-im-chat)

## 0.3.0

- **Chat und Arbeitsschritte (§ 06).** Der Verlauf erfasst Wechsel zwischen Suche, Abruf, Auswertung, Antwort, Code, Bearbeitung, Aufbau, Prüfung und Speichern. Die Anzeige nennt Zeiten, Formate und geprüfte Hostnamen. Sie enthält keine Modellgedanken.
- **Recherche und Dateien (§§ 08 und 12).** Ein Auftrag kann mehrere Formate aus derselben Antwort erstellen. Die Entwurfskarte zeigt fertige Zeilen und die erste Datei öffnet sich nach dem Speichern. Vergleichsdiagramme in Excel und PowerPoint sind bearbeitbar. [Umfang und Grenzen](docs/DOCUMENT-CHECKS.md#dateien-im-chat).
- **Tests.** Acht Browserfälle für die Websuche, zehn für Office, isolierte Tests mit nachgestellten Suchtreffern sowie eine einzelne Anfrage an AI Router mit drei fiktiven Preisen. Beide realen Ausgaben enthielten ein natives Diagramm und wurden mit LibreOffice gerendert.
- **Offen.** Der Entwurf im Chat zeigt einen Ausschnitt. Eine während der Erstellung fortlaufend bearbeitbare Arbeitskopie im rechten Editor und ein vollständiger Praxistest mit öffentlicher Preissuche stehen noch aus.

## 0.2.5

- Die Zellmarkierung lässt die Hintergrundfarbe der Tabelle intakt. Auch im Dunkelmodus bleiben Titel und Zellinhalte beim Auswählen lesbar.

## 0.2.4

- Neue Dateien öffnen sich automatisch neben dem Chat. Auf schmalen Geräten wechselt man über **Chat** und **Datei**. Die Dateikarte öffnet die ursprüngliche Version erneut.
- Für Excel-Vorlagen erstellt Chatbob Eingabezeilen, fixierte Überschriften, Filter und bei einer Statusspalte in Kundenvorlagen eine Auswahlliste.
- Eine passende Folgefrage an die geöffnete Datei zeigt Änderungen zur Prüfung im Editor. Erst die Bestätigung speichert die nächste Version.

## 0.2.3

Der Prüflauf von 0.2.2 stoppte vor dem Image-Build. 0.2.3 enthält die nachstehenden Änderungen und prüft die vergrößerte Vorschau der gespeicherten Dateiversion.

- [Dateien im Chat](docs/DOCUMENT-CHECKS.md#dateien-im-chat) mit Vorschau der ersten Seite, Editor und Download. Die Datei wird zusammen mit der abgeschlossenen Antwort gespeichert.
- Animierte Statusanzeigen für Text und Code, Dokumentinhalt, Dateiaufbau, Änderungen, Speichern und Vorschau.
- Beim manuellen Erstellen von Excel-Dateien können Tabellendaten direkt eingefügt werden. Fehler bei der Druckvorschau lassen sich im Editor erneut prüfen.

## 0.2.1

- Die [Websuche](docs/RESEARCH.md) läuft im Web-Image. Für berechtigte Konten ist sie ohne zusätzlichen API-Schlüssel verfügbar. Bestehende Suchverbindungen bleiben erhalten.
- Während der Antwort zeigt der Chat animiert, ob er nachdenkt, sucht, eine Webseite lädt oder Quellen auswertet. Die Anzeige berücksichtigt reduzierte Bewegung.
- [Unraid](docs/UNRAID.md) verwendet für Web und Office dieselben Pfade und dasselbe Datenbankschema wie 0.2.0.

## 0.2.0

- Die Suche mit Strg+K findet mehrere Nachrichten pro Chat, exakte Begriffe in Anführungszeichen und einzelne Dokumentstellen. Beim Sprung bleibt die Fortsetzung im passenden Zweig erhalten.
- [Gruppenchats](docs/TEAM.md) unterstützen gemeinsame Notizen. [Ereignisquellen](docs/EVENTS.md) lösen Aufgaben aus.
- [Whiteboards und 3D-Ansichten](docs/CANVAS.md), ein [Verzeichnis geprüfter Versionen](docs/EXTENSIONS.md) und ein [Browser für öffentliche Quellen](docs/BROWSER.md) ergänzen den Arbeitsbereich.
- Beim Dazwischenreden pausiert die Sprachausgabe früher. Der Wochenbeginn in der Aufgabenplanung folgt der Profileinstellung.
- Vor dem [Update auf Schema 3](docs/UNRAID.md#installation-und-aktualisierung-verstehen) die komplette Instanz sichern. [Wiederherstellungsprobe](docs/UPGRADE-CHECKS.md).

## 0.1.2

- Alte Startwerte von 1.024 und 2.048 Tokens begrenzen Antworten nach einem Modellimport nicht mehr. Bestehende Konten nutzen die effektiven Obergrenzen ohne erneute Einrichtung. Beim neutralen Einzeltest mit Muse endete die Antwort regulär mit allen 125 Zeilen und der Schlussmarke nach 2.184 Ausgabetokens.
- Nach einem echten Ausgabeabbruch lässt sich eine Antwort gezielt fortsetzen. Die bisherige Antwort bleibt lesbar und ein ungesendeter Entwurf erhalten.
- Während eines laufenden Auftrags überträgt die Weboberfläche Textzuwächse. Beim Wiederverbinden und nach Abschluss erhält sie den aktuellen Gesamtstand. Längere Antworten bieten Sprungmarken zu den gerenderten Überschriften.
- Die Entwurfsspeicherung unterscheidet den versendeten Entwurf von der unmittelbar folgenden Eingabe in einem neuen Chat.
- [Dokumente](docs/DOCUMENT-CHECKS.md) erhalten Sprünge zu versionierten Blatt- und Zellquellen sowie Texterkennung für einzelne oder mehrere PDF-Seiten. Bei 200 % Browserzoom bleiben die Tabellenwerkzeuge erreichbar.
- [Persönliches Gedächtnis](docs/MEMORY-CHECKS.md) kann pausiert und auf lokale Verwendung begrenzt werden. Beim [Abmelden](docs/VOICE-CHECKS.md) schließt die App laufende Wiedergaben und sitzungsgebundene Benachrichtigungen.
- Die Datenbank wechselt auf Schema 2. Vor dem Update einen getrennten Rückfallstand sichern. [Getesteter Rückweg](docs/UPGRADE-CHECKS.md) · [Unraid-Update](docs/UNRAID.md#installation-und-aktualisierung-verstehen).

## 0.1.1

Der Denkaufwand lässt sich direkt am Modellnamen ändern und zurücksetzen. Die vier dokumentierten Chatmodelle von AI Router erhalten ihre jeweiligen Stufen auch bei einem bereits gespeicherten Katalog ohne Stufenangaben. [Details und Grenzen](docs/MODELS.md#denkaufwand).

## 0.1.0

Vorschau für Einzelserver. [Installation](README.md), [Tests T01–T28](docs/ABNAHME.md), [Betrieb](docs/OPERATIONS.md) und [Sicherheitsstand](SECURITY.md).

- Konten, Gruppen und Freigaben, Streaming, Verlauf, Modellkatalog und Auftragsgrenzen sind umgesetzt.
- Dokumententwürfe, versionierte Originaldateien und Wissenssammlungen wurden mit synthetischen Beispielen getestet.
- Direkter Sprachstart und das Unterbrechen sind mit künstlichen Tonsignalen geprüft. Die echten Hardware- und iOS-Tests bleiben offen.
- KI-Integrationstests für Chat, Office, Sprache und Suche erfolgten mit einem externen OpenAI-kompatiblen Anbieter. Für dessen fünf getrennten Tests wurde jeweils eine Anfrage zugelassen.
- Die übrigen Adapter sind auf die in den Fachseiten genannten Testgegenstellen beschränkt. Keine produktiven Integrationsdaten im Repository.
- Betrieb und Wiederherstellung sind in isolierten Docker-Projekten erprobt. Es wurde keine Installation auf einem produktiven Unraid-Host durchgeführt.
