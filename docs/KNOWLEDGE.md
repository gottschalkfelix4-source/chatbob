# Wissen und Fundstellen

Unter **Entdecken → Wissen** öffnet die Lupe neben der Sammlung die Suche. **Quellen und Index** zeigt die freigegebenen Dateien, den Bereich, die aktuelle Fassung und bis zu 50 Versionen. Wer nur die Sammlung verwenden darf, bekommt dadurch keinen Zugriff auf die Dokumente. Angezeigt und durchsucht werden ausschließlich Quellen mit eigener Nutzungsberechtigung. Temporäre Dateien sind ausgeschlossen.

## Lokale Suche

Die normale Testabfrage vergleicht Wörter, zusammengesetzte Begriffe und Phrasen auf diesem Server. Exakte Treffer und seltene Begriffe erhalten höheres Gewicht. Bei mehreren Dokumenten wird jede Quelle separat berechtigt. Die Auswahl der Quellen und Versionen lässt sich einschränken. Ältere Dateiversionen werden in den Treffern als historisch ausgewiesen. **Fundstelle öffnen** springt zur betreffenden Stelle, **Im Chat verwenden** übernimmt Datei, Fassung und Anker als Anhang.

**Volltextindex aufbauen** speichert pro Nutzer, Datei und Revision ein lokales Verzeichnis von Begriffen und Textabschnitten. Ohne Index wird er für die Abfrage im Arbeitsspeicher gebildet. Bei geänderten Ankern, etwa nach Texterkennung, oder einer neuen Dateifassung wird kein unpassender Index verwendet. **Aktualisieren** liest den aktuellen Zustand erneut. Der Papierkorb an der Quelle entfernt die eigenen Indexdaten aller Fassungen. Die Quelldatei bleibt dabei erhalten.

Lange Textstellen werden an Absätzen, Sätzen oder Wörtern mit einem kleinen Überlapp geteilt. Ein Abschnitt enthält bis zu 1.200 Zeichen und zusätzlich bis zu 420 Zeichen aus Gliederung, Tabellenkopf und Zeilenbezeichnung. Als Gliederung dienen unter anderem Markdown-Überschriften und bekannte Word-Überschriftenformate. Bei Tabellen ist die erste mehrspaltige Zeile unter den ersten zwölf Zeilen ein möglicher Kopf. Der CSV-Import berücksichtigt die gewählte Kopfzeilenoption. Diese Heuristik erkennt mehrstufige Tabellenköpfe und frei gestaltete Überschriften nur eingeschränkt.

Im Chat wählt die Sammlung lokal bis zu acht passende Dateien mit ihrem aktuellen gespeicherten Stand aus. Die Kontextübersicht nennt Datei, Revision und verwendete Fundstellen. Ein früher ausgewählter Stand lässt sich ausdrücklich als Dateianhang verwenden. Dokumente werden als unzuverlässige Nutzdaten eingebettet. Für Summen über alle Zeilen **Tabellen analysieren** verwenden. Ein Satz von Fundstellen kann keine vollständige Auswertung ersetzen.

## Optionale Dienste und Abrechnung

1. Die Administration ordnet **Embeddings** und gegebenenfalls **Reranking** je eine freigegebene Verbindung und eine genaue Modell-ID zu. Beide Dienste können eine Preisobergrenze in Euro je Aufruf haben.
2. **Embeddings** kombiniert lexikalische Treffer mit dem Vergleich von Textvektoren. **Vektorindex vorbereiten** zeigt die betroffenen Versionen, den Dienst, sein Ziel, die Anzahl der Abschnitte und die erwarteten Aufrufe. Erst **Datenübermittlung bestätigen** startet die Übertragung. Die lokale Volltextsuche und der normale Chat starten diese Dienste nicht selbst.
3. Der Neuaufbau verarbeitet bis zu 1.024 Abschnitte in Gruppen von höchstens 16. Die Aufrufe erfolgen nacheinander. Nur ein vollständig erfolgreicher Lauf ersetzt den Index. Ein geändertes Modell oder eine geänderte Verbindung macht den alten Vektorindex unbrauchbar. Beim nächsten bestätigten Neuaufbau wird er durch den neuen ersetzt.
4. Eine semantische Testabfrage mit aktuellem Vektorindex sendet dem Embedding-Dienst nur die Frage. Ohne aktuellen Index können zusätzlich bis zu 127 lokal vorausgewählte Textabschnitte übertragen werden. Der Dialog nennt die Anzahl. Die optionale Neusortierung erhält die Frage und bis zu 20 Treffer. Höchstens zehn Ergebnisse werden angezeigt.
5. Die Bestätigung gilt fünf Minuten und ist an Sitzung, Quellen, Abschnitte, Modell, Dienst, Tarif und Frage gebunden. Bei lokaler Einschränkung verhindern die serverseitigen Prüfungen jeden externen Versand. Berechtigungen und Dienstkonfiguration werden vor jeder Übertragung und vor Verwendung des Ergebnisses erneut geprüft. Bei unbekanntem Preis und hartem Kostenlimit wird der Aufruf gesperrt. Je tatsächlichem Stapel wird eine separate Reservierung verbucht. Ein Abbruch stoppt weitere Stapel. Bereits übertragene Anfragen können Kosten verursachen.

Die kompatible Schnittstelle **POST /api/knowledge/query** akzeptiert auch direkt ausgewählte Dateien. Bei solchen Einzelabfragen verlangen optionale Dienste die ausdrückliche Zustimmung und die bestätigten Dienstkennungen aus dem Katalog. Die Sammlungsansicht und der Aufbau von Vektorindizes verlangen zusätzlich eine signierte Vorschau. Die reine Volltextsuche ist auch ohne eingerichtete Dienste nutzbar. Vorgaben zu Berechtigungen gelten genauso bei historischen Treffern. Der Index gehört dem aktiven Konto und ist keine Freigabe. Die Sicherung enthält keine wiederherzustellenden Indexdaten.

## Prüfungen

~~~powershell
uv run python -m pytest -q tests/test_knowledge.py tests/test_boundaries.py
npx.cmd vite build --outDir .local/research-ui/dist
npx.cmd playwright test --config tests/test_research_ui.config.ts test_knowledge_ui.spec.ts
~~~

Die 14 Wissensprüfungen und 10 bestehenden Grenztests bestehen. Geprüft sind unter anderem Berechtigung vor Auswahl und Versand, Kontotrennung, Versionen, OCR-Änderungen, Tabellenkopf, Word- und Markdown-Überschriften, vollständiger Neuaufbau, Abbruch nach dem ersten Stapel, veränderte Ziele, unvollständige Antworten sowie gemeinsame Kontingente. Zwei Chromium-Szenarien mit 360 und 1440 Pixel Breite prüfen Quellenfilter, Indexverwaltung, Bestätigung und Übernahme in den Chat. Dafür dienen synthetische Dateien, temporäre Datenbanken und ein lokaler Testdienst. Die Testvektoren belegen die Abläufe und die Schnittstelle, keine fachliche Trefferqualität eines bestimmten Modells.
