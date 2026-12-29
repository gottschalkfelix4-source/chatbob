# Persönliches Gedächtnis · §10 und T17

## Ausdrückliche Aufträge

Im privaten Chat öffnet „Merk dir, dass ich Beträge in Euro sehen möchte“ einen bearbeitbaren Vorschlag. „Bitte ändere meine Währung von Euro auf CHF“ sucht nach der bisherigen Währung und zeigt vor dem Speichern die Korrektur an. „Vergiss meine bevorzugte Währung“ öffnet die Löschvorschau. „Was weißt du über mich?“ zeigt die persönlichen Einträge.

Der Browser erkennt die Befehle lokal. `POST /api/memory/intent` liest ausschließlich die eigenen Einträge und löst den Auftrag ohne Modell und ohne Schreibvorgang auf. Die anschließende Bestätigung nutzt die bestehenden Speicher- und Löschwege mit Versionsprüfung. Für die Löschung prüft der Server zusätzlich, ob die angezeigten Auswirkungen noch aktuell sind. Eine widersprüchliche Angabe kann nicht still als neuer Eintrag gespeichert werden.

Die Erkennung nutzt feste Sprachmuster. Bei freien Formulierungen hilft die Stichwortsuche. „Ändere das“ verlangt eine Auswahl. Bei aktivem Dokument bleiben allgemeine Anweisungen wie „Ändere die Sprache der Tabelle“ bei der Datei. Projekt- und temporäre Chats sind als persönliche Quellen ausgeschlossen. Ein allgemeiner Löschwunsch führt zu keiner Sammellöschung.

## Automatische Übernahme

Im Modus „Automatisch“ prüft Chatbob den Text einer neu gesendeten persönlichen Nachricht einschließlich abgeschickter Diktate. „Ich mag kurze und präzise Antworten. Wie funktioniert Docker?“ ergibt nur „Ich bevorzuge kurze Antworten.“ Weitere Themen sind Sprache, Währung, Formate, Maßeinheiten sowie die Nutzung oder das Interesse an ausgewählter Technik. Die erweiterte Erkennung vereinheitlicht deutsche und englische Angaben zu festen deutschen Formulierungen. Bisher unterstützte kurze Aussagen bleiben im Original erhalten.

Die Automatik wertet keine vergangenen Gespräche aus. Sie prüft höchstens 1.600 Zeichen und übernimmt höchstens eine eindeutige Präferenz. Bei erkannten Zitaten, Verneinungen, vorübergehenden Wünschen, vertraulichen Angaben, fremden Aussagen, Dokumentaufträgen oder Anhängen verzichtet sie darauf. Feste Wortlisten erkennen nicht jede mögliche Formulierung. Für andere Wünsche steht die manuelle Prüfung bereit.

Widersprüche und der Modus „Nachfragen“ führen zu einem Vorschlag. `GET /api/memory-offers/{mid}/preview` prüft Besitz, Ursprung und Version und liefert ausschließlich die erkannte Angabe. Währung, Datumsformat, Einheiten und Technik aus der Automatik werden bei passenden Themen in neue Gespräche einbezogen. Der aktuelle Gesprächsverlauf bleibt davon getrennt.

Bei aktiver automatischer Websuche bleibt die Erkennung für normale Fragen verfügbar. Sobald tatsächlich eine Websuche stattfindet, entfällt die Übernahme. Unter der eigenen Nachricht zeigt Chatbob den gespeicherten Eintrag mit „Verwalten“ und „Rückgängig“. Eine zwischenzeitlich geänderte Erinnerung bleibt bei einem veralteten Rückgängig-Versuch erhalten.

## Vorschau mit eigener Beispielnachricht

Unter „Was würde Chatbob verwenden?“ eine erste private Nachricht ohne Anhänge eingeben, etwa „Was kostet ein kleiner Server?“. Der Schalter „Lokalen Chat simulieren“ grenzt die Auswahl entsprechend ein. Die Vorschau zeigt geeignete eigene Erinnerungen, den Grund der Auswahl, die Anzahl passender früherer Beiträge und die mögliche Reaktion der Automatik. Für das Ergebnis gelten die aktuellen Profileinstellungen. Änderungen am Beispiel verwerfen das vorherige Ergebnis.

`POST /api/memory/preview` führt dieselbe lokale Auswahl und Entscheidung wie der private Chat aus. Der Endpunkt legt weder Testnachricht noch Erinnerung an. Er ruft kein Modell auf. Statt Texte fremder Objekte zu laden, verknüpft die Oberfläche die gefundenen Kennungen mit der eigenen aktuellen Liste. Eine neue Nachricht in einem bestehenden Gespräch kann durch dessen Verlauf, Anhänge oder eine Suche einen anderen Kontext erhalten.

Die Automatik erkennt nun auch mehrteilige Aussagen zur eigenen technischen Umgebung. Einmalige Angaben, IP-Adressen und Anmeldecodes sind Ausschlussfälle. Ein privates Profil mit abgewählter Personalisierung bleibt auch im Direktaufruf ohne persönliche Quellen. Manuelle Vorgaben zu Sprache und Einheiten werden bei aktivierter Personalisierung berücksichtigt.

## Lokale Prüfung

Die Tests verwenden temporäre Datenbanken, synthetische Konten und einen lokalen Modell-Ersatz. Sie benötigen keine externen Dienste.

```sh
python -m pytest -q tests/test_memory_auto.py tests/test_memory_intent.py tests/test_memory_privacy.py tests/test_memory_preview.py tests/test_personal.py
node node_modules/vite/bin/vite.js build --outDir .local/memory-browser/dist
node node_modules/@playwright/test/cli.js test -c tests/memory-browser/intent.config.ts
node node_modules/@playwright/test/cli.js test -c tests/memory-browser/playwright.config.ts
```

Die Python-Tests prüfen unter anderem automatische Übernahme, Themenbezug, Kontentrennung, Konflikte, veraltete Änderungen, Pausen und die Herkunft gespeicherter Einträge. Der neue Browserlauf prüft die Trennung von Dokumentbefehlen und die Folge Merken, Korrigieren und Vergessen. Dabei dürfen keine Anfragen an `/api/plan` oder `/api/send` ausgelöst werden.
