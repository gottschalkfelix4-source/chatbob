# CSV und TSV im Arbeitsbereich

## Vom Anhang zur Auswertung

1. CSV oder TSV anhängen. Der Server liest die Datei zunächst für die Vorschau. Zeichensatz, Trennzeichen, Dezimalzeichen, Kopfzeile und Datentypen lassen sich pro Datei wählen. Die Vorschau zeigt höchstens zwölf Zeilen, die Typzählungen erfassen alle Zeilen. „Typ prüfen · C15“ bezeichnet den ersten abweichenden Wert der Spalte, auch außerhalb der Vorschau.
2. Bei mehreren Dateien öffnet „Nächste Datei“ den folgenden Schritt. „Zurück“ behält die Auswahl beider Dateien bei. Abbrechen vor dem letzten „Importieren“ legt keine Datei an. Nach der Bestätigung lädt der Chat jeden Anhang getrennt hoch. Erst ein Klick auf den jeweiligen Anhang öffnet die Tabelle.
3. Zellwerte direkt oder über die Formelzeile korrigieren. Umschalt + Eingabe fügt einen Zeilenumbruch ein, Escape verwirft die aktuelle Eingabe. Über den Spaltenkopf lässt sich nach einer Spalte filtern. Das allgemeine Filterfeld und die Suche wirken auf die gesamte Zeile.
4. Zum Sortieren eine einzelne Zelle der gewünschten Spalte oder einen Bereich wählen. Eine Zelle sortiert alle Datenzeilen, ein Bereich sortiert die enthaltenen Zeilen nach der ersten markierten Spalte. Die übrigen Spalten ziehen mit. Eine zuvor erklärte Kopfzeile bleibt an erster Stelle, leere Werte stehen in beiden Richtungen am Ende. Aktive Filter vor dem Sortieren entfernen. Das Ergebnis ist ein Entwurf, bis die neue Version bestätigt ist.
5. „Auswerten“ öffnet die Auswertung der angezeigten gespeicherten Version. Auf schmalen Geräten ist sie unter „Tabellenwerkzeuge“ erreichbar. Die Auswahl beschränkt sich auf Zeilen, die alle aktiven Filter erfüllen. Eine mehrzeilige Markierung grenzt sie zusätzlich ein. „Nur markierte Zeilen“ hebt diese zweite Einschränkung bei Bedarf auf. Die Auswertung erfasst auch passende Zeilen außerhalb des sichtbaren Ausschnitts.
6. Gruppierung, Wertespalte, Kennzahl und Diagramm wählen. Der Dialog nennt die Zahl der verwendeten Zeilen und die Gründe für Ausschlüsse mit höchstens sechs Beispielzellen. „Datentabelle“ zeigt alle Gruppenergebnisse mit genauerem Zahlenwert. Für Bereinigung, Verknüpfungen und neue Dateien in der Bibliothek steht zusätzlich die [Datenanalyse](ANALYSIS.md) bereit.

## Datentypen und Zahlen

- Zeichensätze sind UTF-8 mit oder ohne BOM, Windows-1252 und ISO-8859-1. Die Automatik prüft zuerst UTF-8 und bei einem Dekodierungsfehler Windows-1252. Die automatische Trennzeichenerkennung prüft bis zu 32 Datensätze auf Semikolon, Komma, Tabulator und senkrechten Strich. TSV nutzt standardmäßig Tabulatoren. Mehrdeutige Tabellen manuell prüfen.
- Typen sind Automatik, Text, Zahl, Datum und Wahr/Falsch. Zahlen erlauben ein Vorzeichen und Dreiergruppen gemäß Dezimalzeichen. Beispielsweise bedeutet „-1.234,56“ bei Dezimalkomma den Zahlenwert `-1234.56`. Führende Nullen, mehr als 15 Ziffern, Exponentialnotation und uneindeutige Werte bleiben Text. Erkannt werden Kalenderdaten in ISO- oder deutschem Format ab 1900 und Wahrheitswerte in Deutsch oder Englisch.
- Summe, Mittelwert, Median, Minimum und Maximum verwenden ausschließlich als Zahlen importierte Werte. „Anzahl“ zählt gefüllte Werte der gewählten Spalte, bei „Alle Zeilen“ alle nichtleeren Datensätze. Die Gesamtauswertung verwendet die Einzelwerte aller eingeschlossenen Zeilen. Sie bleibt auch bei unterschiedlich großen Gruppen korrekt. Eingabespalten mit dem Typ Text werden nie stillschweigend in Zahlen umgewandelt.
- Die Berechnung verwendet Dezimalarithmetik. Mittelwerte erhalten höchstens 15 signifikante Stellen. Diagrammbeschriftungen können gerundet sein. Für kleine Beträge und große Summen die Datentabelle oder den Textdownload nutzen.
- Die Auswertung unterstützt bis zu 1.000 Gruppen mit Namen bis 300 Zeichen. Die Grafik zeichnet die ersten 40 Datenpunkte. Alle Gruppen bleiben in der Datentabelle und im Export. Ein Kreisdiagramm benötigt höchstens 40 nichtnegative Werte mit positiver Gesamtsumme. Säulen und Linien erlauben negative Werte.

## Downloads und Zugriffsgrenzen

| Auswahl | CSV oder TSV | XLSX |
| --- | --- | --- |
| Auswertung | Gruppenschlüssel, Kennzahl und Anzahl der einbezogenen Einträge pro Gruppe | Typisierte Zahlen und ein natives, mit den Ergebniszellen verknüpftes Diagramm |
| Datenzeilen | Alle Spalten der gewählten Zeilen mit originalen Feldwerten und Formelschutz | Typisierte Zellen, führende Nullen als Text, Umbrüche, Kopfzeile und Filter entsprechend dem Import |
| Original über das Dateimenü | Unveränderte Bytes der jeweiligen gespeicherten Version, einschließlich möglicher Formeltexte | Entfällt |

Bei „Datenzeilen“ bleiben Werte enthalten, die für die Kennzahl ungeeignet waren. Ausgefilterte Zeilen fehlen. CSV und TSV werden als UTF-8 mit BOM und CRLF ausgegeben. CSV behält das gewählte Trennzeichen außer Tabulator bei. Beim Wechsel von TSV zu CSV dient bei Dezimalkomma das Semikolon als Trennzeichen, sonst das Komma. TSV nutzt Tabulatoren. Text mit Trennzeichen, Anführungszeichen oder Zeilenumbrüchen wird als einzelnes Feld geschrieben. Für Kennnummern mit führenden Nullen ist XLSX eindeutiger, weil manche Tabellenprogramme die Typen von Textdateien beim Öffnen neu bestimmen.

Mögliche Formeln bleiben im Raster und in XLSX Zeichenketten. Sichere Textdownloads und neu gespeicherte Textversionen setzen vor formelverdächtige Inhalte ein Apostroph. Ein unverändert heruntergeladenes Original kann solche Inhalte weiterhin enthalten. XLSX akzeptiert hier bis zu 32.767 Zeichen je Zelle. Gruppenergebnisse mit mehr als 15 signifikanten Stellen oder einem Betrag ab 10¹⁵ führen zu einem Hinweis auf CSV oder TSV. Arbeitsmappen der Auswertung werden vor dem Download erneut eingelesen und auf das erwartete Blatt und die Diagrammreihe geprüft.

Die Importvorschau erfordert das Uploadrecht. Die Dateigrenzen sind 4 MiB für die Vorschau, 50.000 Zeilen, 512 Spalten und 80.000 Felder. Bei der Auswertung prüft der Server Sitzung, Office-Recht, Anzeige- und Nutzungsrecht. Für den Download kommen globales Exportrecht und das Downloadrecht der Datei hinzu. Die Rechte werden nach der Verarbeitung erneut geprüft. Ein erteilter Nachweis gilt für die Sitzung, Dateiversion, Importoptionen, Projektherkunft, Zeilenauswahl, Gruppierung und Kennzahl. Eine andere Auswahl benötigt eine neue Vorschau. Beim Entzug während des Exports wird keine Datei ausgegeben.

Die Auswertung verändert die Quelle nicht und erzeugt keine Aufgabe, keinen Bibliothekseintrag und keine Anfrage an Modelle. Bei offenem Entwurf ist die gespeicherte Auswertung erst nach Speichern oder Verwerfen wieder verfügbar. Der lokale Auswahlüberblick im Raster bleibt nutzbar.

## Lokale Prüfung

Getestet mit synthetischen Konten, einer temporären Datenbank, einem an 127.0.0.1 gebundenen Server und Chromium. Die eigene CSV-Prüfung unterbindet externe Verbindungen. Der Testport 18183 wird von den Browserläufen nacheinander benutzt.

```sh
uv run --frozen python -m pytest -q tests/test_csv_summary.py tests/test_csv_import.py tests/test_analysis.py tests/test_analysis_details.py
node node_modules/vite/bin/vite.js build --outDir .local/csv-ui/dist
node node_modules/@playwright/test/cli.js test --config tests/csv_checks/playwright.config.ts
uv run --frozen python -m tests.csv_checks.verify_output
node node_modules/vite/bin/vite.js build --outDir .local/research-ui/dist
node node_modules/@playwright/test/cli.js test --config tests/test_research_ui.config.ts test_csv_ui.spec.ts
```

- 32 Python-Fälle bestanden. Enthalten sind Typfehler, leere Mengen, Gruppengrenzen, Formelinhalte, Nachweise für eine falsche Version oder Sitzung, Auswahlmanipulation und ein Rechteentzug während der XLSX-Erstellung.
- Fünf neue Browserfälle bestanden. Bei 360 × 800 und 1366 × 850 wurden ein Windows-1252-Mehrfachimport mit Rückweg, eine TSV ohne Kopfzeile, Zeilenauswahl, Filter, Diagramm, mehrzeilige Eingabe, Sortierung und erneute Auswertung der gespeicherten Version 2 geprüft. Der zusätzliche 360-Pixel-Fall prüft die exakte Summe von 999999999999999 und 0,00000000000001.
- Elf echte Browserdownloads wurden mit Python-CSV, ZIP-/XML-Prüfung und openpyxl erneut eingelesen. Unter anderem wurden 234,56 für Nord, 15,44 für Süd und insgesamt 250 geprüft. In gefilterten Daten bleiben der mehrzeilige Eintrag und die Kennung 001 erhalten. Die Arbeitsmappen mit Linien- und Kreisdiagramm verweisen auf die tatsächlichen Ergebniszellen.
- Die zwei bestehenden Importfälle mit Abbruch und Öffnen des zweiten Anhangs bestanden bei 360 und 1440 Pixeln. Screenshots und Downloads der neuen Fälle liegen nach dem Lauf unter `.local/csv-ui/`. Die Prüfung umfasst Browserfenster in den genannten Größen und Dateiparser. Eine Sichtprüfung in einer installierten Desktopversion von Excel oder auf physischer Touch-Hardware steht aus.
