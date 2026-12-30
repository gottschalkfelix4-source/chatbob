# Einstellungen und Vorgaben

## Eine Einstellung finden

Öffne über das Profil **Einstellungen**. In der Kopfzeile öffnet die Lupe die Suche. Gib zum Beispiel „Zeitzone“, „Websuche“, „MFA“ oder „Mikrofon“ ein. Die Eingabetaste führt zum ersten Treffer. Du kannst einen anderen Treffer anklicken oder mit der Tabulatortaste auswählen. Die Suche versteht deutsche und englische Bezeichnungen und Umschreibungen wie „oeffentlich“. Sie durchsucht ausschließlich feste Beschriftungen im Browser. Texte aus deinem Profil, Geräte und persönliche Daten bleiben außerhalb des Suchindex.

Die **Verwaltung** hat eine eigene Suche. Nur die für das Konto verfügbaren Bereiche erscheinen in der persönlichen Navigation. Die Suche öffnet das zugehörige Feld oder den zugehörigen Bereich. Aktionen wie Export, Testzustellung oder Verbindungsprüfung musst du dort ausdrücklich auslösen.

## Persönliche Einstellungen

| Bereich | Wirkung |
| --- | --- |
| Profil | Anzeigename, Darstellung, Sprache der Bedienoberfläche, Zahlen- und Datumsformat, Zeitzone, Wochenbeginn, Einheiten, Begrüßung und Eingabeverhalten. Die Vorschau zeigt Zahlen und Ortszeit. |
| Antworten | Standardmodell, Antwortmodus, Websuche, Modellparameter, bevorzugte Antwortsprache und persönliche Anweisungen. |
| Benachrichtigungen | Zustellwege für Aufgaben. Über **Zustellwege** kannst du Browser-Push und E-Mail prüfen und trennen. Einzelne Aufgaben behalten ihren eigenen Kanal. |
| Sprache | Mikrofon, Erkennungssprache, Stimme und Aufnahmeeinstellungen. Mit [Sprachtext vor dem Senden prüfen](VOICE.md#den-erkannten-text-vor-dem-senden-prüfen) kannst du im klassischen Sprachchat Zahlen und Namen berichtigen. Die Option gilt für dein Konto, die Mikrofonwahl bleibt in diesem Browser. Das Öffnen des Bereichs startet keine Aufnahme. |
| Gedächtnis | Neue Erinnerungen, Verwendung für Antworten und persönliche Verlaufssuche lassen sich getrennt steuern. Änderungen dort werden direkt übernommen. |
| Verbindungen | Eigene Endpunkte und zugehörige Modelle, sofern die Verwaltung das Recht erteilt hat. |
| Sicherheit | Geräte und Sitzungen, Passwort, zweiter Faktor, gegebenenfalls zentrale Anmeldung und persönliche API-Schlüssel. |
| Datenschutz | Persönlicher Export, Import von Unterhaltungen, Löschen der Chatentwürfe und Abmeldung je nach Berechtigung. |

Für **Profil**, **Antworten** und **Sprache** bleiben Entwürfe während des Reiterwechsels im Arbeitsspeicher. Ein Hinweis verlinkt auf noch ungespeicherte Bereiche. Speichere jeden bearbeiteten Bereich vor dem Verlassen der Einstellungen. Beim Schließen oder Neuladen kann der Browser bei offenen Änderungen warnen.

- **Speichern** übernimmt nur die geänderten Werte des aktuellen Bereichs. Eine gleichzeitige Änderung desselben Profilwerts in einem zweiten Fenster führt zu einem Konflikt. Der eigene Entwurf bleibt zum Vergleich erhalten.
- **Verwerfen** lädt die aktuellen gespeicherten Werte und lässt andere Bereiche unberührt.
- Das Rückstell-Symbol am Feld nimmt die persönliche Wahl im Entwurf zurück. **Standardwerte einsetzen** bereitet die Vorgaben für den ganzen Bereich vor. Erst **Speichern** übernimmt diese Änderungen. Eine zurückgesetzte Zeitzone folgt dann auch nach einem Gerätewechsel dem jeweiligen Browser.
- Beim Zurücksetzen des Profils bleibt der Name erhalten. Beim Zurücksetzen der Antworten bleiben die persönlichen Anweisungen erhalten. Für diese gibt es eine eigene Rückstellung. Persönliche Modellparameter für alle Modelle werden bei der Rückstellung der Antworten entfernt. Gedächtnis, Verlaufssuche, Favoriten, zuletzt gewählte Modelle und Kontorechte werden von den Bereichsrückstellungen nicht verändert.

## Vererbung und persönliche Daten

Eine persönliche Modellwahl hat Vorrang vor der Gruppenvorgabe. Bei mehreren Gruppen zählt die erste Gruppe mit einem Wert, sortiert nach absteigender Priorität und anschließend nach Name. Die Anzeige nennt die zuständige Gruppe. Ohne verfügbaren Standard wird das erste erlaubte Modell angezeigt. Ein bereits gewähltes Modell, ein Projekt und die Beschränkung auf lokale Ziele können die Auswahl im aktuellen Chat verändern. Eine Vorgabe erteilt keinen Modellzugriff.

Die Parameterübersicht zeigt die freigegebenen Anfangswerte aus Modell, Gruppe und persönlicher Vorgabe. Ein Antwortmodus und ausdrückliche Änderungen im Chat können diese Werte beeinflussen. Nicht vom jeweiligen Modell unterstützte Parameter werden durch Vererbung nicht aktiviert.

Bei einer externen Modellwahl oder beim Einschalten der Websuche fragt das Formular vor dem Speichern nach. Das Speichern sendet keine Anfrage an Modelle oder Suchmaschinen. Ohne Webrecht oder Dienst ist die Websuche gesperrt. Beim integrierten Suchweg ist die Vorgabe automatisch, sonst aus. Im lokalen Modus bleibt sie ausgeschaltet.

**Keine Vorgabe** bei Einheiten entfernt nach dem Speichern die Anweisung für metrische oder imperiale Maße. Die Antwortsprache ist von der Bedienoberfläche und der Spracherkennung unabhängig. Die gesonderten Voreinstellungen für Maßeinheiten und Sprache gelten nur in persönlichen Chats mit aktivierter Personalisierung. Vorhandene Dokumentwerte bleiben erhalten.

## Verwaltung

Unter **Gruppen** überlässt die Auswahl **Vorgabe anderen Gruppen überlassen** die Entscheidung der nächsten Gruppe. **Keine Modellvorgabe aus nachrangigen Gruppen** setzt ausdrücklich eine leere Vorgabe. Die Vorschau zeigt Auswirkungen auf Konten, Modelle und die wirksame Gruppenvorgabe. Die persönliche Modellwahl anderer Konten bleibt privat.

Unter **Richtlinien** werden geänderte Felder vor der Übernahme mit dem zuletzt geladenen Serverstand verglichen. Die Verwaltung behält andere Aufbewahrungsfristen bei. Der Server vergleicht beim Speichern den mit `If-Match` übermittelten Stand innerhalb derselben Schreibtransaktion. Bei einer zwischenzeitlichen Änderung meldet er einen Konflikt mit HTTP 412. **Verwerfen** lädt danach die aktuellen Werte. Eine verkürzte Aufbewahrung oder der Widerruf öffentlicher Links erfordert eine Bestätigung.

## Lokal nachprüfen

Die Prüfungen verwenden eine temporäre Datenbank und synthetische Konten. Der Browserlauf startet einen eigenen Prozess auf 127.0.0.1, Port 18448, und beendet ihn anschließend. Die konfigurierten Testmodelle brauchen keinen laufenden Anbieter.

```sh
uv run --frozen pytest -q tests/settings
npm run test -- web/SettingsState.test.ts
npm run build -- --outDir .local/settings-ui/dist
npx --no-install playwright test --config tests/settings/playwright.config.ts
```
