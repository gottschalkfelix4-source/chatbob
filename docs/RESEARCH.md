# Recherche und Werkzeuge

## Direkt im Chat

Mit dem Recht **Websuche** können Fragen nach aktuellen Informationen und ausdrückliche Suchaufträge automatisch eine Suche starten. Über **+ → Websuche** lässt sich das Verhalten ändern. Kurze, unauffällige Suchanfragen können ohne zusätzlichen Dialog gesendet werden. Bei erkannten sensiblen Angaben, Anhängen oder direkten Links erscheint eine Vorschau. Die Erkennung ist unvollständig. Für vertrauliche Gespräche die Websuche ausschalten oder **Nur lokal** verwenden.

Bei einer Frage mit **Dateibezug** beziehen sich Wörter wie „aktuell“ oder „neueste“ auf den Dateistand. Im automatischen Modus führt „Wie hoch ist die Summe im aktuellen Stand der Datei?“ daher zu keiner Websuche. Für einen Abgleich mit öffentlichen Quellen gib einen ausdrücklichen Suchauftrag wie „Suche im Internet nach Solarmodulen“, nenne eine zugelassene öffentliche URL oder wähle **Immer suchen**. Auch bei einer aus der vorigen Nachricht übernommenen Datei erscheint vor der Suche die Vorschau. Die Sperre **Nur lokal** bleibt für alle Webabrufe wirksam. [Tests für Dateifragen und Freigabe](../tests/test_research_privacy.py)

Die [Freigabe auf einem schmalen Bildschirm](screens/selection/document-web-360.png) zeigt die übermittelten Suchbegriffe getrennt von den Chatdaten. Bei der integrierten Suche sind die Suchdienste sichtbar. Unter **Details** stehen vollständige Ziele, Modellgrenzen und die verwendeten Dateistellen. **Abbrechen** erhält die Eingabe.

Wenn Datei und Websuche zusammen das Kontextfenster belasten, passt Chatbob den Platz für die Belege an das kleinste beteiligte Modell an. Von den ursprünglich 6.000 reservierten Einheiten entfallen bis zu 5.450 UTF-8-Bytes auf die kodierte Belegliste und 550 auf ihre Einbettung und Zitierhinweise. Die Vorschau zeigt eine verringerte Obergrenze an. Bei langen Treffern gelangen kürzere Auszüge an das Modell. Passt ein Beleg selbst mit gekürztem Text nicht hinein, wird der Grund aufgeführt. Für die Belege müssen mindestens 1.024 Bytes verfügbar sein. Eingabegrenze, Kontext und ausdrücklich gewünschte Ausgabe werden vor dem ersten Abruf geprüft.

Im Web-Image sind Suche und Crawler enthalten. Ohne eigene Suchverbindung ist die integrierte Suche voreingestellt. Unter **Verbindungen** lässt sie sich deaktivieren oder durch einen anderen Dienst ersetzen. Es ist kein zusätzlicher Schlüssel nötig. Für eine Suche braucht der Server Internetzugriff. Je nach Sprache, Filtern und Verfügbarkeit gehen die Suchbegriffe an DuckDuckGo, Wiby, Wikipedia und die Tagesschau. Einzelne Dienste können Anfragen begrenzen oder blockieren.

Bei einer einfachen Suche prüft Chatbob bis zu vier Treffer. Der integrierte Crawler prüft robots.txt, lädt öffentliche Seiten und wählt relevante Textstellen mit einem temporären Suchindex im Arbeitsspeicher aus. Ein Suchauszug bleibt als solcher gekennzeichnet, wenn eine Seite nicht geladen werden kann. Ohne verwendbare Treffer meldet Chatbob den Fehler.

Bei Übersichtsseiten durchsucht der Crawler auch weitere Artikel im Hauptbereich. Lange Absätze werden in Abschnitte mit maximal 380 Zeichen geteilt. Bis zu 4.096 Abschnitte pro Seite gelangen in den temporären Index. Pro Seite übernimmt Chatbob höchstens 1.200 Zeichen aus bis zu drei Fundstellen mit ihrem unmittelbaren Kontext. Auf Installationen ohne SQLite-Volltextsuche greift eine einfachere Auswahl nach übereinstimmenden Wörtern. Die Grenzen für den integrierten Abruf betragen 1 MiB pro Originalseite und 512 KiB für robots.txt.

Auch bei einem direkten Link gewichtet Chatbob die Absätze anhand der Frage. Die Begriffe für diese Auswahl bleiben auf dem Server. Hervorgehobene Zahlen bleiben mit ihrem Satz verbunden. In einfachen HTML-Tabellen stehen die Spaltennamen bei jeder Datenzeile. Das hilft etwa bei einer Preisangabe weit unter dem Tabellenkopf. Die Quellenansicht kennzeichnet diese Aufbereitung.

Die Zuordnung erfordert einen eindeutigen Kopf aus zwei bis 16 Spalten und bis zu 500 gleich breite Datenzeilen. Bei verbundenen Zellen, fehlenden Überschriften oder Zeilen über 380 Zeichen bleibt der sichtbare Text ohne ergänzte Spaltennamen erhalten. Die Aufbereitung untersucht höchstens 32 Tabellen je Seite mit einem Textbudget von 128 KiB für die Zeilendarstellung. Komplexe Tabellen deshalb auf der Originalseite prüfen.

Sperrregeln mit Platzhaltern oder einem markierten Pfadende werden auch nach einer Weiterleitung geprüft. Die zusätzliche Prüfung kann im Zweifel auch erlaubte Unterseiten auslassen, wenn sich allgemeine Verbote und Ausnahmen überschneiden. Erkennbare Zugangsprüfungen zählen nicht als Originaltext. Solche Beschränkungen werden nicht umgangen.

## Eine Recherche starten

1. Die Verwaltung gibt der Gruppe die Rechte **Websuche** und für mehrstufige Läufe **Recherche**. Für Werkzeuge braucht sie außerdem **Werkzeuge** sowie eine Freigabe am konkreten Werkzeug. Für Berichte ist **Export** erforderlich.
2. Optional eine eigene Verbindung für den Suchdienst anlegen. Die Adresse zeigt direkt auf dessen Suchroute. Eine abweichende relative Route kann als `search` oder `social` hinterlegt werden. Eine öffentliche Verbindung verlangt im gemeinsamen Verbindungseditor einen Schlüssel. Interne Dienste erfordern eine ausdrückliche Freigabe der aufgelösten Adresse.
3. Für eine eigene Suche im Dienst `search` die Verbindung und im Modellfeld das Profil eintragen. Im Dienst `social` wird separat eine autorisierte X-Verbindung zugeordnet.
4. Über **Recherchieren** eine Frage eingeben. Im Plan Suchbegriffe prüfen und bearbeiten, Quellen und gegebenenfalls bereits abgerufene Konnektordaten wählen. **Erste Frage testen** überträgt nach Bestätigung nur die erste Suchfrage und die Filter. Für eine direkte Analyse genügt eine öffentliche HTTPS-Adresse. In der Versandvorschau stehen Suchbegriffe, Ziele, Modell, Verlauf und Dokumentauswahl vor dem Start zur Prüfung bereit.
5. Unter **Sprache, Region, Zeitraum und Domains** lassen sich Quellenzahl, Seitenabrufe und Zeit je Modell begrenzen. **Nur Treffer mit Veröffentlichungsdatum** schließt undatierte öffentliche Belege aus. **Zwischen Suchläufen pausieren** bietet eine Entscheidung vor der nächsten Suchanfrage. Alternativ lässt sich die laufende Recherche manuell pausieren.
6. Anklickbare Referenzen führen zum Ausschnitt. Die Quellenansicht exportiert ein editierbares DOCX oder ein PDF mit echten externen Links. Ein vorhandener Suchauszug bleibt bei unerreichbarer Originalseite ausdrücklich als Suchauszug erhalten.

| Dienst | Modellfeld | Vertrag |
| --- | --- | --- |
| Suche | `searxng` oder `default` | [SearXNG Search API](https://docs.searxng.org/dev/search_api.html) mit aktivierter JSON-Ausgabe. GET mit `q`, `format=json`, Sprache mit Region, Safe Search und optionalem Zeitraum. Bei einer Woche wird der Monat angefragt und anschließend nach bekanntem Datum gefiltert. |
| Suche | `tavily` | [Tavily Search](https://docs.tavily.com/documentation/api-reference/endpoint/search) über POST mit JSON. Die Länderwahl wird für DE, US, CH, AT, GB, IT, FR und ES übergeben. |
| Suche | `custom` | GET wie SearXNG mit den zusätzlichen Feldern `region` und `limit`. Antwort als JSON-Objekt mit `results`. Jeder Treffer enthält `title`, öffentliche `url`, `content` oder `snippet`, optional `publishedDate`. |
| Social | `x` oder `default` | [X Recent Search](https://docs.x.com/x-api/posts/search-recent-posts) mit Berechtigung und Bearer-Zugang. Treffer zeigen, soweit geliefert, Autor, Datum und Originalbeitrag. Der Suchzeitraum bleibt durch den Zugriff auf aktuelle Beiträge begrenzt. |

### Eingreifen und mit gespeicherten Belegen fortfahren

Während der Recherche zeigt die Antwort den Verbrauch der gewählten Grenzen. Eine angeforderte Pause greift nach dem aktuellen Suchlauf oder Seitenabruf. Ein Suchlauf der eingebauten Suche kann mehrere Suchdienste anfragen. Während der Pause sind offene Suchläufe abwählbar. **Recherche fortsetzen** führt nur die noch ausgewählten Teile des bestätigten Plans aus. Die Schaltfläche **Jetzt auswerten** beendet die Beschaffung und lässt die vorhandenen Belege auswerten.

Das Zeitlimit umfasst Pausen. Bei Ablauf während einer Pause bleibt der Zwischenstand ohne Modellaufruf erhalten. Bei Ablauf während der aktiven Suche können die schon verfügbaren Belege ausgewertet werden. **Stoppen** beendet den Auftrag. Eine bereits übertragene Anfrage lässt sich damit nicht zurückholen.

Die aktuelle Auswahl mit Belegtext, Titel, URL, Abrufzeit, Quellenart, Angaben zum Datum, möglichen Widersprüchen und fehlgeschlagenen Abrufen wird mit der Antwort gespeichert. Der letzte Stand bleibt bis zur Löschung bzw. bis zum Ablauf des Chats verfügbar. Er enthält kein vollständiges Seitenarchiv. Die offene Warteschlange bleibt im Arbeitsspeicher der laufenden Instanz. Ausstehende Suchbegriffe werden im Fortschrittsprotokoll nicht vorab gespeichert. Nur die ursprüngliche Sitzung darf den laufenden Plan steuern. Änderungen aus veralteten Fenstern werden abgewiesen.

Am Ende des eigenen bearbeitbaren Zweigs öffnet **Mit Belegen weiterarbeiten** die Auswahl bereits abgerufener öffentlicher Webauszüge. Das funktioniert auch nach einem Stopp und erneuten Öffnen des Chats. Social- und Konnektordaten sind von dieser Wiederverwendung ausgeschlossen. Das Modell erhält die ausgewählten Auszüge mit ursprünglichem Abrufdatum. Der berechtigte Chatverlauf bleibt Teil der normalen Kontextprüfung. Abwählen einer Quelle löscht frühere Aussagen über sie nicht.

Ohne neue Suchdienste und Links entstehen dabei keine neuen Webabrufe. Die Modellauswertung ist ein eigener Auftrag mit Versandvorschau und eigenem Budget. Für eine Ergänzung kann man die Websuche einschalten und neue Suchbegriffe eingeben. Ein Seitenabruf im Budget bezeichnet einen Versuch für eine Originalseite. Robots-Prüfung und zulässige Weiterleitungen der integrierten Suche können zusätzliche HTTP-Anfragen verursachen. Die Zahl der Suchanfragen in der Versandvorschau ist eine Obergrenze über alle gewählten Modelle.

### Eine Aussage prüfen

1. In der Antwort die **Quellennummer** anklicken oder per Tab und Eingabetaste öffnen. Bei mehrfach zitierter Quelle erscheint die passende Aussage. Die Pfeile wechseln zur vorherigen oder nächsten Textstelle derselben Quelle. Bei mehreren Belegen lässt sich die Quelle zur selben Aussage wechseln. Esc führt zur ursprünglichen Nummer zurück.
2. Unter **Quellen → Textstellen prüfen** nach fehlenden Verweisen, Zahlen, reinen Suchauszügen oder Meinungsbeiträgen filtern. Die farbige Markierung hilft, die sprachlich ähnliche Stelle im tatsächlich übergebenen Auszug zu finden. Der Link darunter öffnet die Originaladresse in einem neuen Tab. Der Browser nimmt dabei direkt Kontakt mit der Website auf.
3. Für eine neue Gegenprobe **An Originalseite prüfen → Versand prüfen** wählen. Das funktioniert an einer zitierten Webseite am Ende des eigenen bearbeitbaren Zweigs mit einem Modell und den Rechten für Websuche und Recherche. Erst das Bestätigen startet den Auftrag. Ein bereits eingegebener Nachrichtenentwurf bleibt erhalten.

Die Gegenprobe liest die gewählte Aussage aus der gespeicherten Antwort. Sie prüft deren Zugehörigkeit zu Chat, Zweig und aktuell zulässigem Modellkontext sowie die Nummer und die Adresse des Belegs. Pro Gegenprobe sind nur die Abrufregeln unter `/robots.txt` und die bestätigte öffentliche HTTPS-Seite zugelassen. Es gibt keine Weiterleitung, Suchanfrage oder neue Konnektorabfrage. Ein abgelehnter oder erfolgloser Abruf beendet diesen Auftrag vor der Modellauswertung. Das Modell erhält bei Erfolg die ausgewählte Textstelle als Fremdinhalt, den neuen Auszug und den zulässigen Chatkontext. Die bisherige Antwort bleibt bestehen.

Das Öffnen des Lesefensters allein erfordert weder eine Such- noch eine Modellanfrage. Bei jeder Abfrage und beim Zurückkehren in den Browser-Tab prüft Chatbob die Berechtigung erneut. Die Zuordnung von Aussagen und Markierungen entsteht beim Lesen aus der Antwort und den gespeicherten Belegen. Zusätzlich gespeichert werden dafür nur Häufigkeiten und Quellennummern. Verdeckte Arbeitsentwürfe für erzeugte Dateien erscheinen hier nicht. Für die Textstellen zu lokalen Dateien siehe [Wissen und Fundstellen](KNOWLEDGE.md).

**Grenzen der Prüfung.** Chatbob ordnet Zitate satzweise oder pro Tabellenzeile zu. Gruppen wie `[1, 2]` und `[1–3]` sind möglich. Nummern in Codebeispielen zählen nicht mit. Verweise und Adressen müssen zu den tatsächlich verwendeten Quellen passen. Die Ansicht umfasst höchstens 160 erkannte Textstellen innerhalb der ersten 180.000 Zeichen und 5.000 Zeilen. Zeilen über 8.192 Zeichen beenden die Zuordnung. Eine unvollständige Prüfung wird gekennzeichnet.

Die Vorschau kürzt einzelne Aussagen nach 640 Zeichen. Gekürzte Aussagen sind von der Gegenprobe ausgeschlossen. Einfache Schreibweisen wie „12,50 Euro“ und „EUR 12,5“ sind vergleichbar. Prozentpunkte und Prozent bleiben getrennt. Die Prüfung betrachtet bis zu 48 verschiedene Zahlenwerte je Textstelle und nennt bis zu acht fehlende Werte. Abkürzungen, Datumsangaben, mehrdeutige Tausendertrennzeichen und eigene Berechnungen können zu falschen Hinweisen führen. Ein gemeinsames Wort oder eine Zahl kann sich auf einen ganz anderen Sachverhalt beziehen. Auch korrekt nummerierte Belege brauchen eine inhaltliche Prüfung.

### Was in den Bericht gelangt

Die Quellenansicht und die Berichte zeigen die Zahl unterschiedlicher Domains, den Anteil von Volltext- und Suchauszügen und fehlende Datumsangaben. Zitate und übernommene Belege sind einzeln gekennzeichnet. Die Auswahl bevorzugt nach jedem erfolgreichen Abruf weitere Domains und datierte Treffer. Exakt gleiche normalisierte Auszüge und bereits berücksichtigte URLs zählen als Dubletten. Verschiedene Domains belegen keine redaktionelle Unabhängigkeit. Datumsprüfungen verwenden erkennbare ISO- oder Internetdatumsangaben und können Fehler des Herausgebers nicht erkennen.

Bei **Nur Treffer mit Veröffentlichungsdatum** bevorzugt die integrierte Suche Quellen mit prüfbaren Datumsangaben. Undatierte Treffer dürfen noch durch eine freigegebene Originalseite ergänzt werden, solange das Seitenbudget reicht. Ohne Seitenabruf fragt Chatbob dafür nur Dienste ab, die Datumsangaben liefern können. Ein Datum im Fließtext oder ein beliebiger Veranstaltungstermin belegt keine Veröffentlichung.

Chatbob unterscheidet Abrufzeit und Veröffentlichungsdatum. Bei einzelnen Artikeln können Autor und Datum aus eingebetteten Artikelangaben stammen. Externe Verweise darin werden nicht aufgelöst. Die Ansicht kennzeichnet, ob das Datum von der Seite, vom Suchdienst oder aus einem öffentlichen Beitrag stammt. Liegen das Datum der Seite und das Suchdatum mindestens 24 Stunden auseinander, zeigt sie beide Angaben. Der Bericht in DOCX oder PDF enthält ebenfalls beide Daten, die Belegübersicht und bis zu zwölf konkrete Hinweise auf fehlende Verweise, abweichende Zahlen und reine Meinungsbeiträge. Die Exportberechtigung wird beim Start und vor der Auslieferung geprüft.

Es gibt bis zu sechs überprüfbare Suchfragen, maximal zwölf Quellen und ein Gesamtzeitlimit von drei bis 120 Sekunden je Modell. Vergleiche führen getrennte Läufe aus. Die Auswahl der nächsten Belege berücksichtigt bereits vertretene Domains und reserviert Platz für Gegenproben. Die Suchbegriffe stammen ausschließlich aus der Nachricht oder dem bearbeiteten Plan. Dokumente, bereits gefundene Texte und Modellantworten können keine weiteren Suchbegriffe oder Werkzeugaufrufe auslösen.

### Suchbegriffe vor dem Versand prüfen

Chatbob bereitet den Rechercheplan auf der eigenen Instanz vor. In diesem Schritt wird kein Suchdienst aufgerufen. Vor der Aufteilung in Wörter entfernt Chatbob unter anderem erkennbare Pfade mit Leerzeichen, kodierte E-Mail-Adressen, interne Rechnernamen, IP-Adressen, Telefonnummern, IBANs und Zugangsdaten aus kopierten HTTP-Kopfzeilen. Die Prüfung deckt typische Schreibweisen ab. Namen und indirekt identifizierende Angaben können übrig bleiben. Prüfe die Suchbegriffe vor dem Versand, besonders nach dem Einfügen von Text. Wenn nur private Daten erkannt werden, muss eine öffentliche Suchfrage eingegeben werden.

Bei einer Preisrecherche mit anschließendem Excel- und PowerPoint-Auftrag kann Chatbob die Dokumentanweisung aus der vorgeschlagenen Suchfrage entfernen. Der eigentliche Auftrag bleibt für das ausgewählte Modell erhalten. Die Bereinigung der Suchbegriffe ändert den Chatverlauf und den Modellkontext nicht.

**Erste Frage testen** zeigt die bereinigten Begriffe und bei der integrierten Suche alle möglichen Empfänger vor der Bestätigung. Dieser Test prüft die aktuelle Suchverbindung und die Beschränkungen des zugehörigen Projekts. Er lädt keine Originalseiten und ruft kein Modell auf. Bei **Nur Projektwissen** oder **Nur lokal** ist auch die Testsuche gesperrt.

Domainfilter greifen auch bei Unterdomains. Bei direkten Seitenaufrufen gelten immer die Regeln für öffentliche HTTPS-Ziele, ohne weitergereichte Schlüssel, Cookies, Ausnahmezertifikate oder interne Freigaben. Beim integrierten Crawlen sind bis zu zwei Weiterleitungen innerhalb desselben HTTPS-Ursprungs zulässig. Direkt eingegebene Seiten ohne Suchdienst und externe Suchprofile erlauben keine Weiterleitungen. Die Seite wird als Text oder HTML ausgewertet, ohne eingebettete Skripte oder verlinkte Ressourcen zu laden. Lokale Gespräche und lokal gebundene Dateien schließen Webzugriffe aus.

Die Belege für das Modell sind auf 5.450 UTF-8-Bytes begrenzt. Dadurch können bei sehr langen Links oder Auszügen weniger Treffer erscheinen als im Quellenlimit gewählt. Vergleichbare abweichende Zahlen werden als mögliche Widersprüche hervorgehoben. Die Heuristik prüft keine semantische Gleichwertigkeit. Quellen ohne erkennbares Veröffentlichungsdatum bleiben als undatiert sichtbar. Nummer und URL von Verweisen werden gegen den Abruf geprüft. Die inhaltliche Richtigkeit einer Modellschlussfolgerung muss der Leser am Beleg prüfen. Ohne verwertbaren Abruf findet keine Antwortgenerierung statt. Bei aktivem hartem Geldlimit sind Aufrufe von Suchdiensten mit unbekannten Gebühren gesperrt.

## Werkzeuge und Konnektoren einrichten

Unter **Entdecken → Werkzeuge** erstellt die Verwaltung ein Werkzeug mit Beschreibung, Wirkung, zusätzlicher Rechteauswahl, Empfängerfeld, Freigaben, Preisobergrenze, Zeit- und Volumengrenzen. Der Zielserver wird ausschließlich aus der administrativ eingerichteten Verbindung bezogen. Nach Änderung dieser Verbindung muss die Verwaltung das Werkzeug neu prüfen und als neue Version speichern. Neue Versionen und Deaktivierungen entfernen bisherige persönliche Zugänge, Regeln und Aufrufergebnisse dieses Werkzeugs. Die Konfigurationsversionen bleiben im Verlauf erhalten.

- Bei [OpenAPI 3.x](https://spec.openapis.org/oas/v3.1.1.html) lässt sich eine JSON-Beschreibung einfügen. Unterstützt werden relative Pfade, einfache Pfadparameter aus Pflichtfeldern, GET mit einfachen Query-Parametern und POST, PUT, PATCH oder DELETE mit JSON-Objekt. Der Import ruft keine Server oder externen Referenzen aus dem Dokument auf. Die Verbindung prüft den statischen Pfad mit OPTIONS. Eine solche Antwort belegt Erreichbarkeit. Die konkrete Berechtigung ergibt sich beim bestätigten Aufruf.
- Für MCP wird die vollständige HTTP-Route als Basis oder die relative Route `tool` hinterlegt. Der Client verhandelt den [Sitzungsbeginn](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle), verarbeitet [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) mit JSON oder SSE und verwendet [tools/list und tools/call](https://modelcontextprotocol.io/specification/2025-11-25/server/tools). Der Katalog umfasst bis zu 100 Einträge aus der ersten Seite. Importierte Funktionen starten mit der Risikostufe **Extern schreiben**. Die Verwaltung muss die tatsächliche Wirkung prüfen. Bei einem persönlichen MCP-Zugang zunächst die Funktion manuell anlegen, den eigenen Zugang verbinden und anschließend die Verbindung prüfen. Es gibt keinen lokalen Prozessstart, keine automatische Ausführung von Serveranweisungen und keinen OAuth-Dialog.
- Eingaben benötigen ein JSON-Schema vom Typ `object`. Unbekannte Eingabefelder werden abgelehnt. Das Schema unterstützt unter anderem Typen, Eigenschaften, Pflichtfelder, Listen, zulässige Werte und Werte- oder Längenbereiche. Externe Verweise, reguläre Ausdrücke, komplexe Kombinationsschemata und ausführbare Erweiterungen sind ausgeschlossen. Standardfelder wie `format` sind beschreibend. Ein MCP-Aufruf wird anhand von `structuredContent`, andernfalls anhand des Objekts mit dem Feld `content` geprüft.
- Für Dateiablage, Wissen, Kalender, E-Mail und Quellcode wird eine passende API-Funktion oder MCP-Funktion der jeweiligen Kategorie zugeordnet. Jede Person verbindet dafür ausschließlich ihr eigenes Zugriffstoken. Unter **Zugänge** lassen sich persönliche Zugänge trennen und einzelne Leseregeln widerrufen. Im **Verlauf** können Ergebnisse einen eigenen lokalen Suchindex erhalten. Die [Anleitung zu Konnektoren](CONNECTORS.md) beschreibt Verwaltung, Diagnose und Löschung.
- Ein Leseergebnis aus einem Konnektor kann im passenden Projekt und Gespräch im Rechercheplan ausgewählt werden. Dort lässt sich der genaue Auszug vor dem Versand prüfen. Die lokale Suche verwendet die vorhandenen Daten und löst keinen weiteren Konnektorabruf aus. Lokale und temporäre Ergebnisse sind für Webrecherchen ausgeschlossen.

### Freigabe und Grenzen

Die Vorschau zeigt Nutzdaten, Empfänger, Ziel, Kosten und Wirkung. Die Freigabe gilt fünf Minuten und ist an Sitzung, Werkzeugversion, Verbindung, persönliche Anmeldung, Kontext und genaue Parameter gebunden. Ändert sich die Anfrage, ist ein neuer Vorschlag erforderlich. Für geeignete, kostenfreie GET-Lesezugriffe mit identischen Parametern kann eine persönliche Regel für sieben Tage gelten. Auch mit Regel bleibt der Start eine ausdrückliche Auswahl.

Jeder bestätigte Ablauf führt höchstens eine Funktion aus. MCP benötigt zusätzlich den Protokollaufbau. Es gelten bis zu 32 KiB Eingabe, ein bis 512 KiB Werkzeugantwort und eine bis 90 Sekunden Laufzeit. Kontingente werden vor dem Versand atomar reserviert. Die Kosten beruhen auf der konfigurierten Obergrenze des Anbieters. Unbekannte Preise sind mit hartem Geldlimit gesperrt. Abbruch vor dem Versand verhindert den Aufruf. Nach Versand einer schreibenden Operation wird bei Abbruch, Zeitüberschreitung oder ungültiger Antwort **Ergebnis unklar** angezeigt. Zuerst beim Ziel prüfen. Chatbob wiederholt solche Aufrufe nicht automatisch. Die persönliche Historie zeigt bis zu 50 aktuelle Vorgänge mit einer Aufbewahrung von einem Tag, bei temporären Gesprächen höchstens einer Stunde.

## Lokale Nachweise

Die Prüfungen verwenden temporäre Datenbanken, lokale HTTP-Gegenstellen und synthetische Antworten. Bei der integrierten Suche werden die Webdienste und öffentlichen Seiten lokal simuliert. Keine Prüfung benötigt einen echten Anbieterzugang.

```powershell
$env:UV_OFFLINE = "1"
uv run --frozen python -m pytest -q tests/test_research_privacy.py tests/test_research.py tests/test_builtin_search.py tests/test_research_flow.py tests/test_web_crawler.py tests/test_tools.py
node node_modules/vite/bin/vite.js build --outDir .local/research-ui/dist
node node_modules/@playwright/test/cli.js test -c tests/test_research_ui.config.ts test_research_ui.spec.ts
node node_modules/vite/bin/vite.js build --outDir .local/websearch/dist
$env:PLAYWRIGHT_WEBSEARCH_PORT = "18183"
node node_modules/@playwright/test/cli.js test -c tests/websearch/playwright.config.ts
```

Der gezielte Durchlauf umfasst 103 Servertests, acht Chromium-Szenarien für Recherche und Werkzeuge auf 360 und 1440 Pixel Breite sowie acht Chromium-Szenarien zur schnellen Websuche. Die Browserläufe verwenden den Port 18183 nacheinander. Ohne eigene Portangabe verwendet die schnelle Websuche im Test den Port 18449. Die Browserprüfung der schnellen Suche durchläuft die echte Trefferauswertung, die Prüfung der Abrufregeln, den lokalen Suchindex und die Anzeige des Volltextauszugs. Die HTTP-Antworten stammen aus dem Test. Der Beleg zur Ausstattung eines Stadtparks steht im zweiten Artikel und dort erst nach mehr als 4.000 Zeichen.

T21 prüft die Projektgrenzen bei der Einzelsuche. T22 prüft unter anderem die Linkziele, Datumsfilter, Widersprüche, abgewählte Suchläufe, veraltete Steuerbefehle, Pausenablauf, Stopp vor dem Modellaufruf und die spätere Auswahl früherer Belege mit erneuter Freigabe. DOCX und PDF werden mit unabhängigen Lesern geprüft. Die mobilen Tests prüfen den Stopp mit Neuladen und die Weiterarbeit mit einem schon eingegebenen Entwurf. Die Testsuche übermittelt bei Ablehnung der Bestätigung keine Anfrage an die simulierte Suchgegenstelle.

T23 kontrolliert die ausgehenden HTTP-Aufrufe und die unveränderten Freigaben und Erinnerungen nach einer eingebetteten Anweisung. T24 prüft geänderte Empfänger, geänderte Inhalte, Ablehnung, Abbruch, doppelte Ausführung und unsicheren Ausgang. Die Läufe belegen die lokalen Abläufe. Sie belegen weder Verfügbarkeit und Aktualität externer Suchdienste noch die inhaltliche Richtigkeit realer Modellantworten.

### Belegfenster und Einzelprüfung reproduzieren

```powershell
uv run --offline --frozen python -m pytest -q tests/test_research_evidence.py tests/test_knowledge_evidence.py
node node_modules/vite/bin/vite.js build --outDir .local/evidence-ui/dist
node node_modules/@playwright/test/cli.js test -c tests/evidence/config.ts
```

Am 29.12.2026 bestanden die 36 ergänzenden Servertests sowie acht Chromium-Fälle. Letztere verwenden Port 18520 und schreiben ihre Bildschirmbilder nach `.local/evidence-ui/results`. Geprüft werden 360 und 1.366 Pixel Breite, wiederholte Zitate, ein weit unten liegender Zahlentreffer, Filter, Tastaturfokus, das Verwerfen zuvor gelesener Belege bei fehlendem Zugriff, der neue Versand nach Bestätigung und der exakte Sprung in eine Textdatei mit Emoji. Die Prüfung mit axe erfasst schwere und kritische Befunde in den geprüften Dialogzuständen.

Die Servertests enthalten zusätzlich Sperren über robots.txt, Weiterleitungen, Rechteentzug während der Auswertung, Datumskonflikte sowie unabhängige Leser für DOCX und PDF. In einem kombinierten Fall erhielt der Suchdienst nur die freigegebene öffentliche Teilfrage. Erst der Modellaufruf enthielt auch die erlaubte interne Datei. Nach Entzug des Nutzungsrechts waren beide Belegfenster und der Bericht gesperrt. Mit dem zuvor erstellten Versandplan ließ sich auch keine Gegenprobe mehr starten.
