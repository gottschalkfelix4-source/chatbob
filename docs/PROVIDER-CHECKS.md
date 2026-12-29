# Anbieter prüfen und Grenzen verstehen

## Erste Verbindung einrichten oder fortsetzen

Nach dem ersten Administratorkonto öffnet Chatbob **Verwaltung → Verbindungen**. Unter **Einrichtung fortsetzen** ist derselbe Ablauf später wieder erreichbar. Eine bestehende Verbindung und ein konkretes Modell wählen. Modellliste, Antwortprobe für diese ID und Freigabe werden getrennt angezeigt. Die Einrichtung schaltet keine Nutzer oder Gruppen automatisch für ein neues Chatmodell frei.

1. Name, Protokoll und Basisadresse einschließlich Pfad eintragen. Das Auswahlfeld für die Anmeldung bestimmt den Schlüssel-Header. Interne Adressen brauchen die Administratorrichtlinie und eine explizite Bestätigung. Bei Weiterleitung an fremde Systeme die entsprechende Option eingeschaltet lassen.
2. Beim Speichern einer neuen aktiven Verbindung kann der Listenabruf abgewählt werden. Im deaktivierten Zustand entfällt er ebenfalls. Die Adressprüfung einschließlich DNS bleibt beim Speichern aktiv. Ein alleiniger Test der Modellliste stellt keine Chatfrage.
3. Bei gesperrter Liste **Modell-ID eintragen** wählen, die exakte ID und einen Anzeigenamen angeben und speichern. **Antwort prüfen** zeigt den Umfang an. **Chat** startet die einzelne Probe.
4. Über **Freigabe bearbeiten** die Zielgruppe wählen. Die Verbindungsfreigabe gilt zusätzlich. In **Gruppen und Standardmodell** kann das Modell als Standard gewählt werden. Unter **Konten** die wirksamen Rechte eines Mitglieds kontrollieren.
5. **Testchat starten** öffnet das gewählte Modell im Chat. Vor dem Senden die Eingabe, Anhänge und das Ziel prüfen. Das Öffnen löst keine Modellanfrage aus. Für eine neutrale und reproduzierbare Probe ohne Gesprächskontext den Funktionstest verwenden.

Im synthetischen Test erhält die Verbindung `https://inferenz.example.test/team/v1` die ID `team/chat-35b`, den Anzeigenamen „Werkstatt“ und die Gruppe „Lokal“. Bei einem gesperrten `GET /team/v1/models` bleibt `POST /team/v1/chat/completions` nutzbar. Eine zweite Verbindung mit derselben Modell-ID wird eigenständig verwaltet. Die Werte werden im normalen Betrieb weder vorbelegt noch abgefragt.

## Protokolle und wirksame Routen

Die Tabelle nennt die von Chatbob gebildeten Standardpfade relativ zur Basis ohne Versionssegment. Ein vorhandenes Versionssegment am Ende bleibt erhalten. Bei einer Basis mit Präfix wie `/team/v1` bleibt auch `/team` Teil jeder Route. Das Feld **Relative Routen** setzt bei Bedarf explizite Pfade relativ zur eingegebenen Basis. Bei einer expliziten Route ergänzt Chatbob kein Versionssegment. Für einen abweichenden Pfad der Einzelantwort wird der Schlüssel `chatOnce` unterstützt. Der Platzhalter `{model}` wird als Pfadsegment kodiert. Zugangsdaten gehören ausschließlich ins Schlüsselfeld.

| Profil | Liste über GET | Einzelantwort über POST | Ausgabe als Stream über POST | Anmeldung im Dialog |
|---|---|---|---|---|
| Chat Completions | `/v1/models` | `/v1/chat/completions` | gleicher Pfad, SSE | Bearer |
| Responses | `/v1/models` | `/v1/responses` | gleicher Pfad, SSE | Bearer |
| Ollama-Protokoll | `/api/tags` | `/api/chat` | gleicher Pfad, zeilenweise JSON | bei ausdrücklich intern erlaubtem Ziel optional |
| Anthropic Messages | `/v1/models` | `/v1/messages` | gleicher Pfad, SSE | `x-api-key` |
| Google Gemini | `/v1beta/models` | `/v1beta/models/{model}:generateContent` | `/v1beta/models/{model}:streamGenerateContent?alt=sse` | `x-goog-api-key` |

Ein eigener `chat`-Pfad eines Google-Gateways wird auch für Einzelantworten übernommen, sofern kein `chatOnce` angegeben ist. Die Testvorschau zeigt abweichende Pfade getrennt. Es gibt keinen zweiten Versuch über ein anderes Ziel. Die Tabelle beschreibt das Verhalten dieser Anwendung. Kompatibilität, Rechte und tatsächlich verfügbare Modellfunktionen sind beim jeweiligen Dienst einzeln zu prüfen.

## Verbindung und Katalog

Unter **Verwaltung → Verbindungen** lässt sich jede Verbindung einzeln öffnen. Der Dialog zeigt die effektiven Routen. Beim Bearbeiten einer Adresse berechnet Chatbob die Vorschau lokal. Der Schlüssel ist für diese Berechnung entbehrlich und bleibt außerhalb der Vorschauanfrage.

**Modellliste prüfen** fragt genau die Listenroute ab. Bei einer frisch angelegten Verbindung übernimmt die Einrichtung bis zu 32 ausdrücklich als Chatmodelle ausgewiesene Einträge. Weitere Modelle lassen sich auswählen. Bei einer späteren Abfrage bleiben Freigaben erhalten. Für die automatische Zuordnung freier Dienste gilt die eigene Einstellung der Verbindung. Die Suche im letzten erfolgreichen Katalog arbeitet lokal und zeigt den Stand mit Herkunft an. Ein langsames Ergebnis gehört immer zur ursprünglichen Verbindung. Eine inzwischen geänderte Liste kann beim Übernehmen ein erneutes Öffnen erfordern.

Eine gesperrte Listenroute schließt ein Modell mit bekannter ID nicht aus. **Modell hinzufügen** erlaubt die exakte ID. Ein in der letzten Liste fehlendes Modell bleibt sichtbar. Ein erfolgreicher Listenabruf allein bestätigt weder Chat noch Streaming. Ausführliche Angaben enthält [Modellkatalog und Grenzen](MODELS.md).

## Modell prüfen

**Test** berechnet zunächst den Umfang ohne Kontakt zum Anbieter. Die Vorschau zeigt Zielroute, Modell-ID, Testfrage, geschätzte Eingabe, maximale Ausgabe und bei bekannten Preisen den geschätzten Betrag. **Chat**, **Streaming** und **Abbruch** lösen jeweils eine einzelne Anfrage aus. Eine Ausweichverbindung wird nicht aufgerufen. Der Abbruchtest schließt beim ersten sichtbaren Text die lokale Übertragung. Ob der entfernte Dienst die Berechnung beendet oder weiter berechnet, lässt sich daraus nicht ableiten.

Die Ausgabe beträgt höchstens 256 Tokens. Kleinere Modell- und Laufzeitgrenzen gelten weiterhin. Konto, Gruppen, Modell und Verbindung begrenzen den Test wie andere Anfragen. Ein hartes Kostenlimit blockiert einen Test mit unbekanntem Preis. Eine Vorschau reserviert keine Kapazität. Die eigentliche Probe reserviert vor dem Warten und prüft unmittelbar vor dem Versand in derselben Buchung noch einmal Zugriffsrechte, Versionen und das inzwischen verfügbare Budget. Fehler vor der Versandfreigabe geben die Buchung frei. Danach kann die Übertragung bereits Kosten verursacht haben. Liegen beide Tokenzähler vor, wird der gemeldete Verbrauch gebucht. Fehlt die vollständige Rückmeldung, bleibt die Schätzung erhalten.

## Grenzen und Parameter

**Modell bearbeiten → Grenzen anpassen** aktualisiert die wirksamen Tokenwerte nach einer kurzen Eingabepause. Getrennte Ein- und Ausgabegrenzen ergeben für sich kein bestätigtes gemeinsames Kontextfenster. Eine Laufzeitgrenze bleibt auch bei **Anbieterwerte übernehmen** bestehen. Das Entfernen manueller Grenzen ohne Katalogwert führt zum Standardwert zurück. Ein kleineres Nutzerlimit für die Antwort kann zusätzlich gelten.

Unter **Fähigkeiten und Parameter** lassen sich manuelle Korrekturen begründen. Gemeldete und getestete Zustände stammen vom Server. Im Chat zeigt **Anhänge und Werkzeuge → Modellparameter** die wirksamen Einstellungen mit ihrer Herkunft. Eine numerische Null ist eine Vorgabe. Ein fehlender Parameter lässt den jeweils übergeordneten Wert oder den Anbieterstandard gelten. **Chatwerte zurücksetzen** hebt die lokalen Abweichungen für Parameter und Ausgabelänge auf. Die Wahl zur Personalisierung bleibt erhalten. Bei einem Vergleich ist der Denkaufwand modellspezifisch. Der bestehende Wechsel der Modellwahl setzt abweichende Chatwerte zurück.

Die Parametervorschau erhält keine Chattexte, Anhänge oder Schlüssel. Die Berechnung vor dem tatsächlichen Versand kennt zusätzlich den ausgewählten Kontext, eventuelle Werkzeugkosten und das Restbudget. Diese abschließende Prüfung ist verbindlich.

## Verbrauch, Sperre und Entfernen

Im Menü **Mehr → Verbrauch und Warteschlange** einer Verbindung oder eines Modells stehen der aktuelle Zeitraum, die laufenden und wartenden Chat-Aufträge und die belegte Kapazität. **Aktualisieren** lädt den aktuellen Stand. Die Anzeige trennt gemessene Nutzung, Schätzungen und aktive Reservierungen. Übergänge ins nächste Budgetfenster löschen keine laufenden Reservierungen. Die Anzeige nennt auch Aufträge ohne bekannten Preis. Beträge werden ohne Wechselkursumrechnung zusammengezählt. Für gemeinsame Kostenlimits daher eine einheitliche Preiswährung verwenden.

**Deaktivieren** arbeitet lokal und bleibt bei DNS- oder Dienstausfall verfügbar. Die Sperre einer Modell-ID gilt für dieses Ziel und für gebundene Dienste mit derselben exakten ID. Gleichnamige Modelle an anderen Verbindungen bleiben unverändert. Schon übertragene Daten können nicht zurückgerufen werden.

**Entfernen** prüft vorher zugehörige Modelle, Dienste, Gruppenstandards, weitere Referenzen und laufende Aufträge. Die Prüfung gibt keine privaten Titel oder Nachrichtentexte aus. Die endgültige Bestätigung prüft die Abhängigkeiten und die Revision erneut. Bisherige Gespräche bleiben bestehen.

## Fehler beheben und Schlüssel wechseln

- **HTTP 401.** In der Verbindung Anmeldeheader und Schlüssel prüfen. Zum Wechsel unter **Bearbeiten** den Ersatzschlüssel eingeben, Ziel und gegebenenfalls interne Adressen kontrollieren und speichern. Der bisherige Schlüssel wird nicht zurückgegeben. Bereits vorbereitete Tests der alten Verbindungsrevision sind ungültig. Die Probe neu öffnen und den Testumfang vor dem einmaligen Absenden kontrollieren. Den alten Schlüssel beim ausstellenden Dienst widerrufen.
- **HTTP 403.** Berechtigung für Route und Modell beim Dienst prüfen. Eine gesperrte Listenroute ist von einer fehlenden Chatberechtigung zu unterscheiden.
- **HTTP 429.** Kontingent oder Auslastung des Dienstes kontrollieren. Bis zur Freigabe warten. Den Sperrhinweis nicht durch zusätzliche parallele Proben umgehen.
- **Zeitüberschreitung.** Zwischen Warteschlange, Verbindungsaufbau, ausbleibenden Daten und Gesamtlaufzeit unterscheiden. Nach dem Versand kann auch eine fehlgeschlagene Übertragung Kosten verursacht haben. Die Probe wird nicht automatisch wiederholt.

Bei einem Anbieterfehler zeigt die Verbindung einen Supportcode. In **Verwaltung → Audit** nach diesem Code suchen. Der Diagnoseexport enthält eine bereinigte Kategorie und den Zeitpunkt. Er enthält weder den eingegebenen Code noch Zugangsdaten. Die [Prüfung mit lokaler Gegenstelle](../tests/test_provider_failures.py) deckt Rotation, manuelle Wiederholung und in Fehlerantworten zurückgesendete Anmeldedaten ab.

## Reproduzierbare lokale Prüfung

Die Tests verwenden temporäre Instanzen, synthetische Antworten, einen simulierten Resolver und einen seriellen Browserlauf. Für die Browserprüfung müssen die lokalen Ports 18447 und 18449 frei sein. Voraussetzung sind die lokalen Projektabhängigkeiten und Playwright Chromium.

~~~powershell
uv run --offline --frozen python -B -m pytest -q tests/test_provider_compatibility.py tests/test_provider_diagnostics.py tests/test_model_catalog.py tests/test_model_info.py tests/test_output_budget.py tests/test_limits.py tests/test_auth.py
.\node_modules\.bin\vite.cmd build --outDir .local/provider-ui/dist
.\node_modules\.bin\playwright.cmd test --config tests/providers/playwright.config.ts
~~~

Der [Protokolltest](../tests/test_provider_compatibility.py) prüft für alle fünf Profile die Einzelantwort, den Stream, den Abbruch und eine gesperrte Listenroute. Er ersetzt den HTTP-Transport durch lokale Testdaten. Die acht Browserfälle zum [Erststart](../tests/providers/first.spec.ts) und [Katalog](../tests/providers/catalog.spec.ts) decken die geschützte Ersteinrichtung nach einem Eingabefehler, Wiederaufnahme, Testchat, manuelle Modell-ID, deaktivierte Ziele, verspätete Katalogantworten, mobile Grenzvorschau, Kostenbuchung und blockierte Löschungen ab. Sie liefern keine Aussage über Antwortqualität, Preise oder Abbruchverhalten eines echten Dienstes.
