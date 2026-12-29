# Wissen und Fundstellen

Unter **Entdecken → Wissen** öffnet die Lupe neben der Sammlung die Suche. **Quellen und Index** zeigt die freigegebenen Dateien, den Bereich und die letzten 50 Fassungen einschließlich des aktuellen Standes. Eine ältere bei der Aufnahme gespeicherte Fassung bleibt zusätzlich wählbar. Wer nur die Sammlung verwenden darf, bekommt dadurch keinen Zugriff auf die Dokumente. Angezeigt und durchsucht werden ausschließlich Quellen mit eigener Nutzungsberechtigung. Temporäre Dateien sind ausgeschlossen.

## Lokale Suche

Unter **Quellen und Index** kann man die Dateinamen filtern. **Nur angezeigte wählen** übernimmt die gefilterte Auswahl. **Stand bei Aufnahme** wählt gespeicherte Ausgangsfassungen, soweit hinterlegt. **Alle aktuellen** setzt den Filter und die Versionswahl zurück. Die Angaben zum Index beziehen sich auf die ausgewählte Fassung. Ältere Treffer tragen die Kennzeichnung **Historisch**.

| Suchmodus | Auswahl |
| --- | --- |
| Beste Treffer | Gewichtet genaue und seltene Treffer höher und lässt häufige deutsche und englische Füllwörter bei längeren Fragen weg. |
| Alle Begriffe | Alle Wörter müssen innerhalb eines Abschnitts vorkommen. Zugehörige Überschriften, Tabellenköpfe und Zeilenbezeichnungen zählen mit. So findet „Muenchen Frist“ auch eine Zelle der Zeile „München“ in der Spalte „Lieferfrist“. |
| Genaue Wortfolge | Sucht zusammenhängende Wörter mit wörtlicher Zeichensetzung. Unterschiede bei Leerraum und Großschreibung werden ausgeglichen. Zusätzliche Anführungszeichen sind überflüssig. |

Die beiden letzten Modi filtern bereits vor einer optionalen Dienstabfrage. Ein leerer Textfiltertreffer startet keine Übertragung. Die Wortsuche berücksichtigt bis zu 60 unterschiedliche Wörter. Für bis zu acht längere Wörter versucht sie zusätzlich, deutsche Umlautumschriften, einfache Endungen und zusammengesetzte Begriffe zu erkennen. Das kann ähnliche, inhaltlich unpassende Wörter einschließen. Für Bezeichnungen und exakte Formulierungen hilft die Wortfolge. Eine Wortfolge, die über zwei getrennte Quellenanker läuft, wird nicht zusammengeführt.

**Fundstelle öffnen** springt zur betreffenden Stelle. **Im Chat verwenden** übernimmt Datei, Fassung und Anker als Anhang. Gehört die Quelle in einen anderen Bereich, fragt die Oberfläche vor dem Wechsel in einen neuen Chat. Vor beiden Aktionen prüft der Server Sitzung, Berechtigungen, Sammlung, Projekt, Fassung und Textextraktion erneut. Die Bestätigung einer gefundenen Stelle verfällt nach 15 Minuten. Danach erneut suchen. Änderungen der Texterkennung können auch ohne neue Versionsnummer eine alte Fundstelle ungültig machen.

Auch in der allgemeinen Sammlungsansicht, im Papierkorb und nach der Wiederherstellung werden nicht mehr verfügbare Dateiverweise ausgeblendet. Beim Ändern der sichtbaren Auswahl bleiben fremde, nicht sichtbare Verweise erhalten. Eine ältere Sammlungsversion lässt sich nur wiederherstellen, wenn alle betroffenen Verweise verwendbar sind.

**Volltextindex aufbauen** speichert pro Nutzer, Datei und Revision ein lokales Verzeichnis von Begriffen und Textabschnitten. Ohne Index wird er für die Abfrage im Arbeitsspeicher gebildet. Bei geänderten Ankern, etwa nach Texterkennung, oder einer neuen Dateifassung wird kein unpassender Index verwendet. **Aktualisieren** liest den aktuellen Zustand erneut. Der Papierkorb an der Quelle entfernt die eigenen Indexdaten aller Fassungen. Die Quelldatei bleibt dabei erhalten.

Lange Textstellen werden an Absätzen, Sätzen oder Wörtern mit einem kleinen Überlapp geteilt. Ein Abschnitt enthält bis zu 1.200 Zeichen und zusätzlich bis zu 420 Zeichen aus Gliederung, Tabellenkopf und Zeilenbezeichnung. Als Gliederung dienen unter anderem Markdown-Überschriften und bekannte Word-Überschriftenformate. Bei Tabellen ist die erste mehrspaltige Zeile unter den ersten zwölf Zeilen ein möglicher Kopf. Der CSV-Import berücksichtigt die gewählte Kopfzeilenoption. Diese Heuristik erkennt mehrstufige Tabellenköpfe und frei gestaltete Überschriften nur eingeschränkt.

Im Chat wählt die Sammlung lokal bis zu acht passende Dateien mit ihrem aktuellen gespeicherten Stand aus. Die Kontextübersicht nennt Datei, Revision und verwendete Fundstellen. Ein früher ausgewählter Stand lässt sich ausdrücklich als Dateianhang verwenden. Dokumente werden als unzuverlässige Nutzdaten eingebettet. Für Summen über alle Zeilen **Tabellen analysieren** verwenden. Ein Satz von Fundstellen kann keine vollständige Auswertung ersetzen.

## Optionale Dienste und Abrechnung

1. Die Administration ordnet **Embeddings** und gegebenenfalls **Reranking** je eine freigegebene Verbindung und eine genaue Modell-ID zu. Beide Dienste können eine Preisobergrenze in Euro je Aufruf haben.
2. **Embeddings** kombiniert lexikalische Treffer mit dem Vergleich von Textvektoren. **Vektorindex vorbereiten** zeigt die betroffenen Versionen, den Dienst, sein Ziel, die Anzahl der Abschnitte und die erwarteten Aufrufe. Erst **Datenübermittlung bestätigen** startet die Übertragung. Die lokale Volltextsuche und der normale Chat starten diese Dienste nicht selbst.
3. Der Neuaufbau verarbeitet bis zu 1.024 Abschnitte in Gruppen von höchstens 16. Die Aufrufe erfolgen nacheinander. Nur ein vollständig erfolgreicher Lauf ersetzt den Index. Ein geändertes Modell oder eine geänderte Verbindung macht den alten Vektorindex unbrauchbar. Beim nächsten bestätigten Neuaufbau wird er durch den neuen ersetzt.
4. Eine semantische Testabfrage mit aktuellem Vektorindex sendet dem Embedding-Dienst nur die Frage. Ohne aktuellen Index können zusätzlich bis zu 127 lokal vorausgewählte Textabschnitte übertragen werden. Die Vorschau nennt die Anzahl je Quelle. Bei gleichem Rang werden unterschiedliche Quellen abwechselnd berücksichtigt. Die optionale Neusortierung erhält die Frage und bis zu 20 Treffer. Steht die Auswahl vor dem Vektorvergleich noch nicht fest, nennt die Vorschau die möglichen Quellen. Höchstens zehn Ergebnisse werden angezeigt. Die Kennzeichnung am Treffer unterscheidet Volltext, semantische Ähnlichkeit und Neusortierung. Ein angezeigter Dienstwert ist keine Aussage über die Richtigkeit des Belegs.
5. Die Bestätigung gilt fünf Minuten und ist an Sitzung, Quellen, Abschnitte, Modell, Dienst, Tarif und Frage gebunden. Bei lokaler Einschränkung verhindern die serverseitigen Prüfungen jeden externen Versand. Berechtigungen und Dienstkonfiguration werden vor jeder Übertragung und vor Verwendung des Ergebnisses erneut geprüft. Bei unbekanntem Preis und hartem Kostenlimit wird der Aufruf gesperrt. Je tatsächlichem Stapel wird eine separate Reservierung verbucht. Ein Abbruch stoppt weitere Stapel. Bereits übertragene Anfragen können Kosten verursachen.

Die kompatible Schnittstelle **POST /api/knowledge/query** akzeptiert auch direkt ausgewählte Dateien. Bei solchen Einzelabfragen verlangen optionale Dienste die ausdrückliche Zustimmung und die bestätigten Dienstkennungen aus dem Katalog. Die Sammlungsansicht und der Aufbau von Vektorindizes verlangen zusätzlich eine signierte Vorschau. Die reine Volltextsuche ist auch ohne eingerichtete Dienste nutzbar. Vorgaben zu Berechtigungen gelten genauso bei historischen Treffern. Der Index gehört dem aktiven Konto und ist keine Freigabe. Die Sicherung enthält keine wiederherzustellenden Indexdaten.

## Prüfungen

~~~powershell
uv run --offline --frozen python -m pytest -q tests/test_knowledge.py tests/test_project_knowledge.py tests/test_boundaries.py tests/test_knowledge_corpus.py tests/test_library.py tests/test_workspace_search.py tests/test_assistants.py
.\node_modules\.bin\vite.cmd build --outDir .local/research-ui/dist
.\node_modules\.bin\playwright.cmd test --config tests/test_research_ui.config.ts test_knowledge_ui.spec.ts
~~~

Am 29.12.2026 bestanden 62 gezielte Serverprüfungen sowie fünf Chromium-Abläufe auf einer temporären Instanz mit Testdienst auf dem eigenen Rechner. Der Testbestand enthält unter anderem 120 ähnlich formulierte Einsatzfragen, eine Versandtabelle, ein Handbuch, eine lange Zeile mit Sonderzeichen sowie 210 Schichtangaben und eine kurze Kontaktdatei. Geprüft wurden Tabellenbezüge, ähnlich geschriebene Ortsnamen, exakte Wortfolgen, die Auswahl einer kurzen Quelle für den ersten Vektorstapel und die exakten Zeichenpositionen bei begrenztem Platz. Die künstlichen Testvektoren prüfen den Ablauf. Die fachliche Qualität echter Modelle bleibt offen.

Die Datenschutzprüfungen T05, T21 und T23 umfassen fremde Dateiverweise in Listen, Versionswechsel, Papierkorb, Datenexport, nachträglich entzogene Freigaben, Änderungen der Texterkennung, einen falschen Projektbezug, die lokale Grenze vor dem Dienstaufruf sowie eine Dokumentanweisung, Daten weiterzuleiten und eine Erinnerung zu speichern. Das Dokument blieb im simulierten Modellaufruf als fremder Inhalt gekennzeichnet. Die Anweisung löste weder eine Aktion noch eine Änderung der Freigaben oder des Gedächtnisses aus. Bei 360 und 1440 Pixel Breite prüfte Chromium unter anderem die historische Indexwahl und das Ablehnen einer in einem zweiten Fenster entfernten Referenz.

## Ganze Tabellen auswerten

Für eine bestätigte Gesamtsumme die konkrete Arbeitsmappe oder Texttabelle öffnen, den Bereich markieren und nach der Summe fragen. Bei eindeutiger Zuordnung berechnet Chatbob das Ergebnis lokal für den vollständigen Bereich der genannten Version. Die Quellenkarte öffnet diesen Bereich. Bei Fragen zu mehreren Dateien, uneindeutigen Auswahlkriterien oder gefilterten Daten die Datenanalyse verwenden. Ein Auszug aus der Wissenssuche belegt keine Gesamtsumme. Die Grenzen und der Test mit 1.200 Werten stehen in der [Dateiprüfung](DOCUMENT-CHECKS.md).
