# Tabellenanalyse

Öffne **Anhänge und Werkzeuge → Tabellen analysieren** oder **Tabellen analysieren** in einer geöffneten XLSX-, CSV- oder TSV-Datei. Der Dialog verwendet die gewählte gespeicherte Version. Speichere offene Änderungen vorher. Für ODS oder XLS steht eine gesonderte Importkopie als XLSX über den Office-Dienst zur Verfügung.

## CSV und TSV importieren

Wähle Dateien im Chat oder über **Tabelle hochladen** in der Analyse. Bei mehreren Anhängen prüfst du jede CSV und TSV einzeln. Der Server liest die Vorschau ohne Dateieintrag oder Suchindex. Die letzte Bestätigung startet den Upload der gesamten Auswahl. Beim Abbrechen bleibt die Auswahl ungespeichert.

1. Prüfe **Zeichensatz** und **Trennzeichen**. Automatisch wird UTF-8 mit oder ohne BOM gelesen. Bei ungültigem UTF-8 versucht Chatbob Windows-1252. ISO-8859-1 steht zusätzlich zur Auswahl. Die Trennzeichenerkennung vergleicht bis zu 32 Datensätze mit Komma, Semikolon, Tabulator und senkrechtem Strich. TSV nutzt standardmäßig Tabulatoren. Bei mehrdeutigen Daten das Trennzeichen ausdrücklich auswählen.
2. Wähle **Dezimalzeichen**, **Kopfzeile** und die Datentypen. Über jeder Spalte kann die allgemeine Vorgabe einzeln geändert werden. Die Vorschau zeigt bis zu zwölf Zeilen und je Feld 140 Zeichen. Typzählungen beziehen sich auf alle nicht leeren Werte außerhalb der Kopfzeile. Gültige Datumsangaben sind ISO-Kalendertage oder Tag, Monat und Jahr mit Punkten. Zahlen mit führenden Nullen und mehr als 15 Ziffern bleiben als Text erhalten. Das gilt auch für Werte, die nicht zur gewählten Spalte passen. Für Kennungen wie Kontonummern den Spaltentyp **Text** wählen.
3. Nach dem Import übernehmen Raster, Analyse und Arbeitsmappenexport die Einstellungen. Die Analyse lässt die Kopfzeile und das Dezimalzeichen für den aktuellen Rechenweg ändern. Als Text festgelegte Spalten behalten diese Eigenschaft. Beim Sortieren im Raster bleibt eine festgelegte Kopfzeile stehen.
4. Die erste Dateiversion bleibt bytegenau erhalten. Sie kann Inhalte enthalten, die ein anderes Programm als Formel liest. Für den Austausch mit Tabellenprogrammen **Sichere CSV-Datei**, **Sichere TSV-Datei** oder **XLSX** wählen. Die sicheren Textausgaben verwenden UTF-8 mit BOM und stellen möglichen Formeln ein Apostroph voran. Änderungen erzeugen eine neue Version im gewählten Zeichensatz, ebenfalls mit diesem Schutz. In XLSX sind solche Werte ausdrücklich Textzellen. Mehrzeilige Felder und doppelte Anführungszeichen werden beim Schreiben neu maskiert. Die Schreibweise der Anführungszeichen und Zeilenenden kann sich dabei ändern.

Texttabellen sind auf 4 MiB, 50.000 Zeilen, 512 Spalten und 80.000 Werte begrenzt. XLSX erlaubt hier bis zu 32.767 Zeichen je Zelle. Sehr lange Felder und unvollständige Anführungszeichen können den Import verhindern. Eine abweichende Zeichencodierung lässt sich vor der Bestätigung wechseln.

## Arbeitsschritte

1. Datei, Tabellenblatt, erste Zeile, Überschriften und Dezimalzeichen auswählen. Die Spaltenübersicht zeigt den ermittelten Typ, leere Werte, unterschiedliche Werte und bis zu drei Beispiele. Gemischte Spalten zeigen die Verteilung der erkannten Typen. Maßgeblich für die Zahlenerkennung in Textfeldern ist das gewählte Dezimalzeichen. Zahlen aus Excel werden direkt verwendet.
2. Bei Bedarf eine zweite Tabelle im selben Arbeitsbereich auswählen. Der linke Abgleich behält jede linke Zeile, der innere nur Treffer. Leere Schlüssel verbinden keine Zeilen. Rechts müssen die Schlüssel eindeutig sein. Bei einem Konflikt nennt der Server die Zeile. Durch die Option zum Ignorieren der Großschreibung kann ein sonst eindeutiger Schlüssel mehrdeutig werden.
3. Über **Daten bereinigen** Leerzeichen entfernen, identische linke Zeilen zusammenfassen und Pflichtfelder festlegen. Vollständig leere Zeilen werden übersprungen. Standardmäßig werden typische Summenbezeichnungen in der ersten Spalte ausgeschlossen, damit vorhandene Summen nicht doppelt zählen. Bei echten Kategorien wie „Gesamt“ diese Option abschalten.
4. Eine neue Spalte aus zwei Spalten oder einer Spalte und einer Konstanten bilden. Möglich sind Addition, Subtraktion, Multiplikation und Division. Die Berechnung findet vor den Filtern statt. Nicht lesbare Zahlen und Division durch null bleiben leer. Bis zu sechs Filter gelten gemeinsam. Textvergleiche ignorieren die Großschreibung. Größenvergleiche erwarten eine Zahl.
5. Gruppierung, Kennzahl, Reihenfolge und Diagramm wählen. **Anzahl** ohne Messspalte zählt Zeilen, mit Messspalte nur befüllte Felder. Summe, Mittelwert, Median und Extremwerte beziehen sich auf gültige Zahlen. Die Gesamtkennzahl wird über alle verwendeten Werte neu berechnet. Beim Mittelwert gehen somit alle Einzelwerte mit gleichem Gewicht ein.
6. **Auswerten** zeigt Diagramm und Datentabelle. Mit Maus, Berührung oder Tastatur einen Punkt oder die zugehörige Tabellenzeile wählen. **Einzelwerte prüfen** zeigt alle zugehörigen Datensätze und den jeweils verwendeten Zahlenwert. Bei Anzahl trägt jede gewertete Zeile 1 bei. Ein leeres Gruppenfeld und der tatsächlich eingegebene Text „(leer)“ ergeben unterschiedliche Gruppen.
7. **Ausschlüsse prüfen** zeigt alle übergangenen Zeilen und den jeweils ersten zutreffenden Grund. Nach Grund filtern oder in Schritten zu 50 Zeilen blättern. **Berechnungsweg und Ausschlüsse** zeigt Quellen, Spalten, Rechenweg, Filter und die ersten 30 Beispiele. Die bereinigte Tabelle kann Zeilen ohne gültigen Messwert enthalten.
8. Eine Zelladresse in den Details öffnet die gespeicherte Quelle in der geprüften Version und schließt die Analyse. Für verknüpfte Zeilen gibt es getrennte Adressen je Quelle. Die Auswahl springt zur Messspalte, zur Spalte des Ausschlusses oder bei berechneten Werten zur ersten zugehörigen Eingabespalte der jeweiligen Datei. Ohne Ansichtsrecht bleibt die Koordinate reiner Text. Die Vorschau kürzt lange Werte auf 300 Zeichen.
9. **Tabelle speichern** erzeugt eine neue XLSX mit editierbarer Zusammenfassung, nativem Diagramm, bereinigten Daten und Rechenweg. Der berechnete Wert wird bei geeigneten Zahlen als arithmetische Formel gespeichert. Die gruppierten Kennzahlen bilden den Stand der Analyse ab. Nach Änderungen im Blatt „Daten“ die Auswertung erneut starten. **Bericht speichern** erzeugt ein editierbares DOCX mit Datentabelle, Berechnungsweg und einer Abbildung für die ersten 24 Gruppen. Die Originaldateien bleiben erhalten.

## Grenzen und Rechte

Die Berechnungen laufen ohne Modell, Netzwerkaufruf oder frei ausführbaren Code. Die Analyse verwendet die bereits vorhandene Office-Verarbeitung. Nur sicher nachgerechnete Excel-Formeln werden übernommen. Fehlerzellen und Formeln mit bloß zwischengespeichertem Wert zählen als leer. Importierte Texte werden im Export ausdrücklich als Text geschrieben. Das gilt auch für Texte, die mit einem Gleichheitszeichen beginnen.

Die Vorschau benötigt Office und die Nutzungsberechtigung an jeder Quelle. Für neue Ergebnisdateien werden zusätzlich Upload, Export, Downloadberechtigung und bei einem Projekt dessen Bearbeitungsrecht geprüft. Die Ausgabe bleibt im Projekt der Quelldatei und erbt lokale Einschränkungen und die kürzeste temporäre Lebensdauer. Die Berechtigungen werden nach der Auswertung und unmittelbar vor Speicherung nochmals geprüft. Beim Speichern berechnet der Server den gewählten Plan erneut. Eine geänderte Auswahl, abweichende Sitzung oder geänderte Quelldatei erfordert eine neue Vorschau.

In einem aktiven Projekt bietet die Analyse nur dessen Tabellen an. Der Server verhindert Verknüpfungen über Projektgrenzen und leitet das Ausgabeprojekt immer aus der Quelle ab. Bei jedem Aufruf von `POST /api/analysis/details` wird der Plan erneut berechnet und gegen Sitzung, Dateistand und Berechtigungen geprüft. Ein übergebener Punkt bezieht sich auf die bestätigte sortierte Gruppenliste.

Die Grenzen sind 160.000 Felder einschließlich Leerstellen, vier Millionen Textzeichen nach der Verknüpfung und 1.000 Gruppen. Kreisdiagramme erlauben bis zu 24 Gruppen mit nichtnegativen Werten und positiver Summe. Vor einer XLSX-Ausgabe prüft Chatbob zusätzlich, ob die editierbare Arbeitsmappe ins Office-Raster passt. Große Ergebnismengen lassen sich per Filter eingrenzen.

## Geprüfter Ablauf

Die ergänzenden Tests in `tests/test_analysis_details.py` prüfen Nullwerte, abweichende Gruppenreihenfolge, Beteiligung beider Tabellen, mehr als 50 Ausnahmen sowie Rechteentzug während der Seitenerzeugung. Der [isolierte Browserlauf](CODE.md#lokale-funktionsprüfung) prüft 55 Einzelwerte über zwei Seiten, filtert auf ungültige Messwerte und öffnet die gespeicherte Quelle bei B59 auf 360 und 1440 Pixel Breite.

```powershell
uv run python -m pytest -q tests/test_analysis.py tests/test_csv_import.py
npx.cmd vite build --outDir .local/research-ui/dist
npx.cmd playwright test --config tests/test_research_ui.config.ts test_analysis_ui.spec.ts test_csv_ui.spec.ts
```

19 Servertests und vier Chromium-Tests mit 360 und 1440 Pixel Breite bestanden. Der Browserablauf lädt eine CSV hoch, berechnet aus Menge und Preis 3.300 €, inspiziert einen Datenpunkt, wechselt auf ein Liniendiagramm, filtert auf 3.000 € und öffnet die neuen XLSX- und DOCX-Dateien. Der Importtest bricht eine Vorschau ab und bestätigt anschließend zwei Dateien mit unterschiedlichen Zeichensätzen und Typvorgaben. Die Servertests lesen die Dokumente zusätzlich mit openpyxl und python-docx und prüfen unter anderem Formeln, Diagramme, Datentypen, Verknüpfungen, Kontotrennung, Rechteentzug während der Speicherung und den Umgang mit importierten Formeltexten.
