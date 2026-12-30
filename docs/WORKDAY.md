# Vom Sprachchat zur geprüften Excel-Datei und zur Erinnerung

Der Browserablauf in `tests/workday/journey.spec.ts` verbindet die Abschnitte 01, 08, 09 und 11. Die Testkonten Ada und Lena sind gleichzeitig in getrennten Browserprofilen angemeldet. Beide verwenden eine nur für den Durchlauf angelegte Datenbank.

## Reproduzieren

Die Playwright-Installation benötigt lokales Chromium, die Entwicklungsabhängigkeiten von Node und die über uv installierten Python-Pakete. Im Projektstamm müssen die Loopback-Ports 18460 bis 18462 frei sein.

```powershell
node_modules\.bin\vitest.cmd run web\taskSchedule.test.ts
node_modules\.bin\playwright.cmd test --config tests/workday/config.ts --reporter=list
```

Für Firefox denselben Playwright-Aufruf mit `--browser firefox` wiederholen. Die drei Fälle liefen am 30. Dezember in Chromium und Firefox mit virtueller Tonquelle durch. Bei ausbleibendem Eingangskanal zählt der Audioprozessor einen stummen Block zur Sprechpause. Damit erkennt Firefox das Ende des Satzes auch dann, wenn der virtuelle Eingang keine Audiodaten mehr liefert. Zwei vollständige Firefox-Wiederholungen mit getrennten lokalen Ports bestanden. Der Windows-Testbrowser WebKit bot keinen Mikrofonzugriff.

Der Test nutzt die mit `tests/fixtures.py` erzeugten Dateien `Kosten.xlsx` und `Hinweis.txt`. Der Browser speist ein synthetisches Signal in einen virtuellen Audiokanal und spielt die Antworten stumm ab. Auf Port 18462 antwortet ein lokaler Testdienst mit vier festen deutschen Transkripten, drei gestreamten Textantworten und WAV-Daten. Er hält die Bearbeitung vor dem letzten Zeichen an, bis die Live-Vorschau geprüft ist. Der Test kontrolliert die Frage, die Modell-ID, die übergebenen Dokumentwerte und die maximale Zahl gleichzeitig laufender Anfragen. Es gibt keine externen Aufrufe, Geräteeingaben oder echten Benachrichtigungsdienste.

### Mit einem eigenen lokalen Modell prüfen

Für den [optionalen Test](../tests/local_workbook.py) benötigst du die Entwicklungsabhängigkeiten und einen bereits laufenden, ausdrücklich für den Test vorgesehenen Chatdienst auf diesem Rechner. Er muss unter `http://127.0.0.1:PORT/v1/chat/completions` ohne Authentifizierung verfügbar sein und das gewählte Modell lokal ausführen. Stelle vorab sicher, dass der Dienst keine Anfragen weiterleitet. Trage seinen Port und seine tatsächliche Modell-ID ein. Die folgenden Werte sind Beispiele.

```powershell
uv run --frozen python -m tests.local_workbook --port 1234 --model "meine-modell-id"
```

Der Prozess erzeugt eine temporäre Instanz mit einer neuen synthetischen Mappe. Er schickt nacheinander drei Aufträge an dasselbe Modell.

1. Ändere ausschließlich C3 von 150 auf 165. Der Test akzeptiert nur diesen Vorschlag und kontrolliert 3.360 € auf beiden Blättern.
2. Erkläre die Differenz von 60 € in einem Satz. Nenne vier Stück und die beiden Einzelpreise 150 und 165 € ohne fremde Beträge. Chatbob muss die Differenz außerdem aus B3 und C3 belegen. Danach setzt der Test B3 manuell auf fünf.
3. Erstelle eine grüne Regel für D2:D4 und Werte über 625,50 €. Der Test prüft die gespeicherte Regel, das Diagramm, die Formel in D3, 3.525 € auf beiden Blättern und den unveränderten ersten Download.

Bei abweichender Modellantwort scheitert die Prüfung. Sie verändert weder die Einrichtung der Vorschau noch deine bestehende Datenbank. Die Laufzeiten gelten für die drei vollständigen Modellaufträge. Die [automatisierte Gegenprobe](../tests/test_local_workbook.py) verwendet einen kontrollierten lokalen HTTP-Dienst. Ob ein bestimmtes Modell die Struktur zuverlässig erstellt, zeigt erst der Lauf mit diesem Modell.

### Ergebnis mit Qwen3 4B auf der CPU

Am 30. Dezember 2026 lief die Probe mit [Qwen3 4B Instruct 2507](LOKALES-MODELL.md). Die drei Aufträge dauerten in einem erfolgreichen Lauf 6,893 s, 14,586 s und 5,412 s. Die gespeicherten Werte, Formeln und die Regel stimmten. Der Satz zur Differenz war sprachlich holprig. Mit `--show-answer` zeigst du die Modellantwort im Terminal an.

In einem frühen Lauf unter Last reichten 180 Sekunden nicht zum Abschluss. Ein weiterer Lauf enthielt neben der richtigen Differenz erfundene Preise und Mengen. Die Probe beanstandet nun auch zusätzliche Zahlen und vertauschte Preise. Für eine enge Rückfrage zu einer eindeutig belegten Differenz bekommt das Modell die relevanten Zellen und eine geprüfte Gleichung. Die Anzeige **Lokal nachgerechnet** stellt den Rechenweg neben die frei formulierte Antwort.

Der [zusätzliche Browsertest](../tests/preview_model.mjs) arbeitete gegen eine getrennte Installation unter `/vorschau/`. Die erste Modellanfrage änderte nur C3, die zweite erklärte vier Stück zu je 15 € mehr. Mit eSpeak NG über Vosk mussten [beide Transkripte korrigiert](VOICE-CHECKS.md#lokaler-stand-nach-081--30-dezember) werden. Die anschließende Eingabe in B3 erhöhte die Summe auf 3.525 €. Der Download stimmte bytegenau mit v3 überein, der ursprüngliche mit v1. Die getippte [Erinnerungsvorschau](screens/selection/model-deadline-1440.png) nannte Kosten.xlsx v3 und den 31. Dezember um 09:00 Uhr in Berlin. Das Formular löste keine weitere Modellanfrage aus. In dieser Installation blieb die Aufgabe ungespeichert.

| Eingabe in Chromium | Preisvorschlag | Erklärung | Download und Termin |
|---|---:|---:|---|
| Tastatur | 8,473 s | 13,066 s | v3, 3.525 €, nächste Kontrolle am Werktag |
| eSpeak NG über Vosk, danach korrigiert | 6,740 s | 13,568 s | v3, 3.525 €, nächste Kontrolle am Werktag |
| Hedda über Vosk, ohne Textkorrektur | 9,872 s | 18,921 s | v3, 3.525 €, nächste Kontrolle am Werktag |
| Hedda über Whisper, ohne Textkorrektur | 22,829 s | 25,465 s | v3, 3.525 €, nächste Kontrolle am Werktag |

Die Zeiten gelten für je einen vollständigen Modellauftrag und enthalten keine Sprech- oder Korrekturzeit. Die CPU-Auslastung unterschied sich zwischen den Läufen. Die Zeiten erlauben keinen Vergleich der Erkennungsgeschwindigkeit. Dafür gibt es den [Vergleich mit identischen Tonaufnahmen](VOICE-CHECKS.md#vergleich-der-lokalen-erkennung). Der folgende separate Durchlauf mit kontrollierten Antworten prüft zusätzlich die tatsächliche Speicherung, Ausführung, Zustellung und das zweite Konto.

### Rückfrage nach dem manuellen Speichern

In der [erweiterten Browserprobe](LOKALES-MODELL.md#wiederholbare-browserprobe-mit-testdaten) mit `--full` wurde der [erste Vorschlag](screens/selection/model-discard-1440.png) verworfen. Die Tabelle zeigte wieder 3.300 € und es gab nur v1. Der zweite Auftrag erzeugte nach Freigabe v2. Der Test öffnete die heruntergeladene v2 mit openpyxl und lud dieselben Bytes als gleichnamige neue Datei in die Testinstanz. Die Rückfrage bezog sich weiter auf das Original.

Nach der Änderung von B3 auf fünf lautete die getippte Frage „Wie hoch ist jetzt die Gesamtsumme in Planung!D5? Nenne in einem Satz die Menge, den Einzelpreis und die Zeilensumme für Speicher aus dem aktuellen Stand der Datei.“ Die [Antwort auf Grundlage von v3](screens/selection/model-v3-1440.png) nannte 3.525 €, fünf Stück, 165 € und 825 €. Qwen formulierte zwei Sätze. Die v3 im Download stimmte bytegenau mit der bestätigten Fassung überein. Formel, Diagramm, Blattverweis und die unveränderten Originalbytes von v1 wurden erneut geprüft.

Mit der Tastatur dauerte die letzte Antwort 50,745 s, im Lauf mit Whisper und Hedda 62,190 s. Die vier Modellaufträge im zweiten Durchlauf waren der verworfene Vorschlag (7,289 s), der angenommene Vorschlag (9,378 s), die Erklärung zum Unterschied (23,745 s) und die Rückfrage zu v3. Die drei erkannten Sprachtexte wurden ohne Korrektur bestätigt. Für Vosk und dieselbe Stimme lagen die vier Zeiten bei 13,492 s, 17,413 s, 28,429 s und 72,082 s. In beiden Durchläufen stimmten die Summen. [Im Vosk-Transkript stand ein Wort doppelt](VOICE-CHECKS.md#vergleich-der-lokalen-erkennung). Die App beschränkte trotzdem beide Preisaufträge auf C3. Das sind einzelne CPU-Messungen unter unterschiedlicher Last.

Im ersten Versuch hatte „aktueller Stand“ eine automatische Websuche vorbereitet. Die App stoppte wegen des zu großen Kontexts noch vor dem Versand. Die [korrigierte Erkennung](RESEARCH.md) plant bei Dateifragen nur auf ausdrücklichen Wunsch eine Websuche. Das lokale Modell behielt sein Kontextlimit von 8.192 Tokens.

### Die kurze Frage und ein zweites Konto

Bei der [Referenzprobe mit zwei Konten](acceptance-1230/model-reference.json) lief die Spracheingabe über einen virtuellen Eingang mit der deutschen Stimme Hedda und Whisper. Unter Windows rechnete das lokale Qwen3 4B auf der CPU. Die [Testanleitung](LOKALES-MODELL.md#wiederholbare-browserprobe-mit-testdaten) verwendet `--reference --pair`.

| Was geschah | Beobachtung |
|---|---|
| C3 markieren und nur den Speicherpreis um zehn Prozent erhöhen | Die beiden Modellaufrufe für den verworfenen und den angenommenen Vorschlag dauerten 10,114 s und 11,026 s. Beide enthielten genau eine direkte Änderung. |
| v2 herunterladen, mit LibreOffice öffnen und dieselben Bytes als weitere Datei hochladen | LibreOffice zeigte auf beiden Blättern 3.360 €. Die weitere Datei behielt eine eigene Kennung. |
| „Warum sind das 60 Euro mehr?“ ohne weiteren Text sprechen | [Das Modell nannte beide Preise und die unveränderte Menge](screens/selection/reference-60.png). Chatbob rechnete die Differenz selbst nach. Die Quelle blieb die ursprüngliche Datei in v2. Modellzeit 27,231 s. |
| Die Menge auf fünf setzen, v3 speichern, erneut fragen und herunterladen | Qwen nannte 825 € für Speicher und 3.525 € insgesamt. LibreOffice bestätigte den Gesamtbetrag auf beiden Blättern. Modellzeit 81,244 s. |
| Interne Erinnerung für den nächsten Werktag speichern | Genau eine Aufgabe für die ursprüngliche Datei, zum 31.12.2026 um 09:00 Uhr in Europe/Berlin. Die Vorschau und der gespeicherte Termin stimmten überein. Die spätere Zustellung wurde gesondert mit kontrollierter Uhrzeit geprüft. |
| Angemeldet als Lena nebenher eine eigene Datei lesen | Vor der Bestätigung hatte Lena keinen Zugriff auf die Tabelle. Die [Freigabe zum Ansehen](screens/selection/model-peer-view.png) gestattete die Vorschau. Entwurf, Download, Modell und Aufgabe blieben gesperrt. [Nach dem Widerruf](screens/selection/model-peer-revoked.png) waren die offenen Tabellenwerte und der Dateiname verschwunden. Lena konnte ihre eigene Datei weiter öffnen. |

Die erste Prüfung des Leserechts zeigte trotz erfolgreicher Vorschau eine Fehlermeldung. Der Editor hatte zusätzlich nach einem nur für Bearbeiter zugänglichen Entwurf gefragt. Mit der Korrektur blieben die Entwurfsabfrage sowie Schaltflächen für Chat und Analyse aus. Beim direkten Aufruf blieb der Entwurf gesperrt. In der [Dateiauswahl zum Anhängen](screens/selection/view-only-picker-360.png) sieht Lena die Lesefreigabe und kann die eigene Datei auswählen.

In einem früheren Versuch stimmte die Rechnung, doch die Modellantwort behauptete eine veränderte Gesamtmenge. In einem weiteren fehlte der alte Preis. Die Modellanweisung verlangt nun beide Preise und die unveränderte Menge bzw. bei einer Mengenänderung den konstanten Preis. Die Anzeige **Lokal nachgerechnet** benennt den konstanten Faktor gesondert. Sie beruht auf den gespeicherten Werten. Frei formulierte Antworten können weiterhin Fehler enthalten.

## Geprüfte Schritte

| Vorgang | Erwartung und beobachtetes Ergebnis |
| --- | --- |
| Ada wählt das Büromodell, lädt die Tabelle hoch und fragt nach den Kosten. Lena lädt eine eigene Textdatei hoch. | Beide Dateien sind zunächst nur für das jeweilige Konto sichtbar. Die Ausgangssumme beträgt 3.300 €. |
| Ada markiert B3:C3 über die Zelladresse und spricht den Auftrag für zehn Prozent mehr Speicherpreis. | Enter setzt den Fokus ins Raster. Das Modell erhält die Markierung und Version 1. C3 steigt von 150 auf 165. Schon im laufenden Entwurf zeigt D5 den Wert 3.360. Nur Version 1 ist gespeichert. |
| Ada prüft die Änderung und die drei berechneten Auswirkungen. | D3 steigt von 600 auf 660. D5 und Bericht!B1 zeigen je 3.360. Beide Bestätigungsschritte sind erforderlich. Bis zum ausdrücklichen Weiterhören bleibt das Mikrofon aus. |
| Ada ändert B3 von 4 auf 5, speichert und fragt nach der Berechnung. | Das gleiche Modell erhält Version 3 mit 5 × 165 = 825, der Formel in D5 und dem Verweis aus Bericht!B1. Die Summe ist 2.400 + 825 + 300 = 3.525 €. |
| Ada lädt die Arbeitsmappe im Browser herunter. | Die Bytes stimmen mit Version 3 überein, Version 1 blieb unverändert. `check_download.py` öffnet den Download separat mit openpyxl, verifiziert Formeln, Blattverweis, Fixierung, Filter und Diagramm und rechnet die Summe unabhängig nach. |
| Ada spricht eine Erinnerung für den nächsten Werktag um 9 Uhr. | Das Formular zeigt eine einmalige Aufgabe für die Zeitzone Europe/Berlin. Ein ausgeschlossener Tag verschiebt die Vorschau. Die Vorschau enthält Kosten.xlsx v3 und löst keinen Modellaufruf aus. Erst Speichern legt eine Aufgabe an. |
| Der Test ruft die Aufgabenverarbeitung zum Termin und eine Woche später auf. | Nur eine Ausführung, eine interne Benachrichtigung für Ada und keine für Lena. Die Systemzeit bleibt unverändert. |
| Ada teilt die Datei zum Lesen und widerruft die Freigabe. | Vor der Bestätigung ist der Zugriff gesperrt. Danach kann Lena die Version 3 in der Bibliothek öffnen und 3.525 € sehen. Die Formelzeile ist schreibgeschützt, der Download gesperrt. Nach Widerruf verschwindet das bereits geöffnete Raster beim nächsten Zugriffstest. Die Bibliothek zeigt den Namen weder während einer erneuten Prüfung noch nach einem simulierten HTTP-Fehler 403 oder der anschließenden Aktualisierung. Nach erneuter Freigabe und Rückkehr zur Tabelle sind Titel und Inhalt wieder sichtbar. |
| Lena prüft eine weitere Erinnerung ohne Uhrzeit. | 09:00 ist als Vorschlag gekennzeichnet. Bei einem simulierten Freitag in Berlin liegt der nächste Werktag am Montag, wahlweise am Samstag. Die andere Zeitzone berücksichtigt ihr eigenes Kalenderdatum. Eine manuelle Datumsänderung bleibt erhalten. Abbrechen speichert nichts. |

## Eine Summe über mehrere Versionen verfolgen

Ein weiterer [Browserfall](../tests/workday/journey.spec.ts) beginnt erneut mit **Kosten.xlsx v1**. Eine getippte Anweisung nennt C3, während D5 als markierte Zelle ausgewählt ist. Chatbob fragt nach einer eindeutigen Zuordnung. Ohne Bezug auf die Markierung lässt sich explizit C3 auswählen. Beide Versuche erzeugen weder Aufgabe noch Modellaufruf.

Anschließend bereitet die simulierte Spracheingabe die wöchentliche Prüfung von **Planung!D5** vor. Der geänderte Name eines Postens in v2 löst keine Nachricht aus. Der neue Preis in v3 verändert die Summe von 3.300 auf 3.360 €. Bei Eintreffen des Hinweises arbeitet das Konto bereits mit v4 und 3.525 €. Die Rückkehr aus dem Hinweis öffnet v3. Von dort lässt sich die Änderung gegenüber v2 über D3 bis C3 verfolgen. Der Aufgabenverlauf öffnet auch den früheren Stand. [Bedienung und Grenzen](TASKS.md#eine-markierung-überwachen)

## Grenzen

Die Testantworten prüfen die Verarbeitung der Daten durch die App. Aussagen über die Sprach- und Rechenqualität eines Modells erfordern eigene Tests. Die lokalen Sprachmessungen stehen in [VOICE-CHECKS.md](VOICE-CHECKS.md). Die Prüfung per openpyxl ist ein Strukturtest. Die Darstellung in einem separaten Office-Programm ist ein eigener Teil der Office-Abnahme. Feiertage erfordern explizite Datumsangaben. Montag bis Freitag sind die Voreinstellung für den nächsten Werktag. Bei „werktags“ fragt die App weiterhin nach der gewünschten Wochenregel.
