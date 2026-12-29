# Vom Sprachchat zur geprüften Excel-Datei und zur Erinnerung

Der Chromium-Test in `tests/workday/journey.spec.ts` verbindet die Abschnitte 01, 08, 09 und 11. Die Testkonten Ada und Lena sind gleichzeitig in getrennten Browserprofilen angemeldet. Beide verwenden eine nur für den Durchlauf angelegte Datenbank.

## Reproduzieren

Die Playwright-Installation benötigt lokales Chromium, die Entwicklungsabhängigkeiten von Node und die über uv installierten Python-Pakete. Im Projektstamm müssen die Loopback-Ports 18460 bis 18462 frei sein.

```powershell
node_modules\.bin\vitest.cmd run web\taskSchedule.test.ts
node_modules\.bin\playwright.cmd test --config tests/workday/config.ts --reporter=list
```

Der Test nutzt die mit `tests/fixtures.py` erzeugten Dateien `Kosten.xlsx` und `Hinweis.txt`. Der Browser speist ein synthetisches Signal in einen virtuellen Audiokanal und spielt die Antworten stumm ab. Auf Port 18462 antwortet ein lokaler Testdienst mit vier festen deutschen Transkripten, drei gestreamten Textantworten und WAV-Daten. Er hält die Bearbeitung vor dem letzten Zeichen an, bis die Live-Vorschau geprüft ist. Der Test kontrolliert die Frage, die Modell-ID, die übergebenen Dokumentwerte und die maximale Zahl gleichzeitig laufender Anfragen. Es gibt keine externen Aufrufe, Geräteeingaben oder echten Benachrichtigungsdienste.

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

## Grenzen

Die Testantworten prüfen die Verarbeitung der Daten durch die App. Aussagen über die Sprach- und Rechenqualität eines Modells erfordern eigene Tests. Die lokalen Sprachmessungen stehen in [VOICE-CHECKS.md](VOICE-CHECKS.md). Die Prüfung per openpyxl ist ein Strukturtest. Die Darstellung in einem separaten Office-Programm ist ein eigener Teil der Office-Abnahme. Feiertage erfordern explizite Datumsangaben. Montag bis Freitag sind die Voreinstellung für den nächsten Werktag. Bei „werktags“ fragt die App weiterhin nach der gewünschten Wochenregel.
