# T17 · Persönliches Gedächtnis und frühere Chats

Geprüft am 28. Dezember 2026 mit getrennten Testkonten, temporären Datenbanken und synthetischen Nachrichten. Alle Modellantworten für diese Prüfung stammen aus einem lokalen Testmodul. Die Prüfung kontrolliert die tatsächlich vorbereiteten Nachrichten, die Herkunftsangaben und die gespeicherten Zustände. Aussagen eines Sprachmodells über seine eigenen Speicherfähigkeiten gelten dafür nicht als Nachweis.

## Was Benutzer steuern

Unter **Einstellungen → Gedächtnis** regeln drei Entscheidungen den Umgang mit früheren Angaben.

- **Neue Erinnerungen** startet ausgeschaltet. Auf ausdrücklichen Wunsch gibt es einen Bestätigungsdialog. Im Fragemodus kann ein eindeutiger Satz im privaten Chat einen Vorschlag erzeugen. Die automatische Übernahme ist auf einzelne unkritische Sätze zu Antwortsprache, Stil und Währung beschränkt. Ein Widerspruch erfordert eine Bestätigung.
- **Gespeicherte Präferenzen für Antworten verwenden** kann bei eingeschaltetem Gedächtnis unabhängig von der Speicherung deaktiviert werden. Einzelne Einträge lassen sich zusätzlich pausieren, bearbeiten oder befristen. Ausschalten oder Pausieren erhält die gespeicherten Angaben. Eigene Profilanweisungen sind davon getrennt.
- **In früheren privaten Chats suchen** ist ein eigener, standardmäßig inaktiver Schalter. Ausschalten entfernt die Indexeinträge des Kontos. Beim Wiederaufbau wird ausschließlich die aktuelle Zulässigkeit der Nachrichten ausgewertet. Das löst weder eine erneute Speicherung als Erinnerung noch einen Modellaufruf aus.

**Verwendeter Kontext** führt zur aktuell freigegebenen Erinnerung oder zum Ursprung einer früheren Frage. Für einen erneuten Versuch lässt sich der Eintrag oder der gesamte Quellchat ausschließen. Die Erinnerungsdetailansicht zeigt die aktuelle Fassung. Frühere Fassungen werden nicht als Textkopien an Antworten angehängt.

**Vergessen** entfernt die Erinnerung und sperrt betroffene Nachrichten und daraus abgeleitete Antworten für den künftigen Modellkontext. Die ursprüngliche Unterhaltung bleibt im eigenen Verlauf lesbar. Ein vorhandener Ursprungschat wird aus der persönlichen Verlaufssuche ausgeschlossen. Die Folgenvorschau zeigt pro Chat die Anzahl der Nachrichten, Freigaben und verbleibenden Erinnerungen. Wer auch den Ursprungschat entfernen möchte, kann ihn ausdrücklich in den Papierkorb legen. Dabei entfallen zugehörige Freigaben. Wiederherstellen des Chats aktiviert die vergessene Information nicht erneut.

## Messung

Der gezielte Python-Prüflauf bestand mit **58 von 58 Fällen** in 50,79 Sekunden. Darin enthalten sind 13 eigene Gedächtnisfälle sowie die angegebenen Regressionstests für Chat, Konten, Quellen, Freigabelinks, Aufgaben und Wiederherstellung. **Vier Chromium-Abläufe** bestanden in 16,6 Sekunden. Der Produktionsbuild gelang. Für ein JavaScript-Paket über 500 kB meldete Vite eine Größenwarnung.

| Prüfung | Beobachtung |
|---|---|
| Speichern, Widerspruch und Korrektur | Gleichwertige Angaben erzeugten keine zweite Erinnerung und veränderten weder Frist noch Versionsstand. Eine abweichende Präferenz wurde vorgelegt. Nach der Bestätigung fiel der bisherige Wert aus dem Kontext. Eine veraltete Bestätigung und ein veraltetes Rückgängigmachen ergaben HTTP 409. |
| Abgelehnte Vorschläge | Der Vorschlag erschien weder als neuer Eintrag noch als spätere Verlaufsquelle oder Material für eine Zusammenfassung. |
| Alte und wiederholte Angaben | Sowohl markierte Quellen als auch eindeutige ältere Wiederholungen wurden beim Vergessen gesperrt. Die ursprünglichen Texte blieben sichtbar. Eine erneute Verarbeitung der betroffenen früheren Frage wurde abgewiesen. Eine neue, bewusst formulierte Angabe war in einem neuen Chat möglich. |
| Auswahl und Budget | Freie Notizen ohne passende Begriffe blieben ungenutzt. Gespeicherte Präferenzen erhielten zusammen höchstens 1.600 Zeichen. Aus dem Verlauf kamen höchstens drei verschiedene Textauszüge zu je 500 Zeichen. Ein Test mit fünf passenden längeren Notizen und fünf passenden früheren Fragen hielt diese Grenzen ein. |
| Konten und Berechtigungen | Das zweite Konto konnte fremde Einträge weder einsehen noch ändern. Eine Chatfreigabe berechtigte nicht zum Ändern der persönlichen Suchentscheidung des Eigentümers. In einem fremden Chat erschienen keine eigenen Profilanweisungen oder gespeicherten Präferenzen. Projekte und temporäre Chats blieben getrennt. |
| Laufende Antwort | Während der Ausgabe wurden getrennt eine Erinnerung pausiert, eine Erinnerung vergessen und die Verlaufssuche ausgeschaltet. Der nächste Textblock erschien in keinem der drei Fälle. Der bereits bestätigte Text blieb erhalten. |
| Löschung mit Ursprung | Fehlende Vorschau ergab HTTP 428. Umbenennung oder geänderte Rechte nach der Vorschau ergaben HTTP 409. Nach Bestätigung waren die Freigabe und der Verlaufsverweis entfernt. Andere gespeicherte Erinnerungen blieben erhalten. |
| Migration und Wiederherstellung | Vorhandene Profile und widersprüchliche Alteinträge blieben lesbar. Ältere Werte verdrängten keine neuere ausdrückliche Korrektur. Ein gelöschter Ursprung entfernte die lokale Einschränkung nicht. Nach beiden Wiederherstellungswegen, zwei Neustarts und wiederholter Indexierung blieben vergessene Angaben gesperrt. Eine gleichlautende Angabe eines anderen Kontos blieb verfügbar. |
| Bedienung | Im Browser funktionierten automatische Aufnahme, Prüfung eines Widerspruchs, Wiederholung ohne gewählten Quellchat, Sprung zur Ursprungsnachricht, Pausieren und gemeinsames Löschen. Abbrechen setzte die Auswahl zur Chatlöschung zurück. Bei 375 × 812 Pixeln ließ sich die gefilterte Liste ohne horizontales Scrollen bedienen. |

## Erneut prüfen

Im Projektstamm mit installierten Abhängigkeiten und lokal verfügbarem Playwright-Chromium ausführen. Die Browserkonfiguration startet einen getrennten Testserver auf der Loopback-Adresse an Port 18440 und verwendet keinen bereits gestarteten Server.

```sh
uv run --frozen pytest -q tests/test_memory_privacy.py tests/test_personal.py tests/test_ops_restore.py tests/test_boundaries.py::test_T17_consent_correction_undo_cleanup_and_exclusions tests/test_chat.py tests/test_links.py tests/test_provenance.py tests/test_accounts.py --tb=short
npm run build -- --outDir .local/memory-browser/dist
npx --no-install playwright test -c tests/memory-browser/playwright.config.ts --reporter=list
```

Die [Python-Prüfungen](../tests/test_memory_privacy.py) arbeiten mit Wegwerfdaten. Die [neuen Browserabläufe](../tests/memory-browser/flows.spec.ts) und der [bisherige T17-Ablauf](../tests/ui/privacy.spec.ts) verwenden denselben [isolierten Testserver](../tests/memory_browser.py). Der [eigene Nachweis zur Wiederherstellung](UPGRADE-CHECKS.md) beschreibt den Wechsel von Schema 1 und 2 auf Schema 3.

## Grenzen

- Der [lokale Abgleich](../server/memory.py) erkennt definierte Satzmuster und passende Begriffe. Er kann beliebige Umschreibungen in unabhängigen Nachrichten nicht zuverlässig als dieselbe Information erkennen. Freie Angaben, Zitate, Anhänge und Werkzeugantworten werden nicht automatisch als Erinnerungen übernommen.
- Der Verlaufsindex speichert Kennungen und Zeitpunkte. Die eigentlichen Texte bleiben in den Chatnachrichten. Das Vergessen einer Präferenz ist keine Löschung aller Originaltexte, Dateiinhalte, Exporte oder bereits übermittelten Daten. Bei Bedarf die betroffenen Chats getrennt löschen und die Aufbewahrungsfristen für Papierkorb und Sicherungen beachten.
- Ein alter Sicherungssatz kennt nur die Entscheidungen zum Zeitpunkt des zugehörigen Rechtestands. Für den Wiederanlauf gelten die [Regeln zur Wiederherstellung](OPERATIONS.md). Die Prüfung misst die Freigaben und den Modellkontext. Eine Aussage über das Antwortverhalten eines externen Modells lässt sich daraus nicht ableiten.
