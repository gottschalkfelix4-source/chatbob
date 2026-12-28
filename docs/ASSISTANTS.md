# Assistenten und Vorlagen

## Einen Assistenten einrichten

Unter **Entdecken → Assistenten → Assistent** trägst du Name, Kurzbeschreibung, Symbol und Anweisungen ein. Ergänze bei Bedarf Gesprächseinstiege, Stil und Ausgabeformat. Ein fest gewähltes Modellprofil gilt im Chat und beim Test. Mit **Im Chat wählen** bleibt die Modellauswahl offen.

Wissensquellen und Werkzeuge verweisen auf eine bestimmte Version. Eine neuere Version lässt sich gezielt auswählen. **Kein persönlicher Kontext** ist die Voreinstellung. Bei persönlichem Kontext gelten die Einstellungen und Rechte der Person, die das Gespräch führt. Im Projekt und beim privaten Test bleibt dieser Kontext ausgeschaltet.

1. Speichere den privaten Entwurf. Auf dem Desktop siehst du rechts daneben das Testgespräch. Auf dem Smartphone liegt es unter der Konfiguration.
2. Wähle eine Testfrage und dann **Test prüfen**. Vor dem Senden zeigt Chatbob Modell, Ziel, Eingabe, Quellen und verfügbare Kosteninformationen. Für jede Runde gelten die üblichen Rechte, Kontingente und Freigabeprüfungen.
3. Sende den Test und prüfe die Antwort. Du kannst im Testverlauf nachfragen, eine laufende Antwort stoppen oder den Test zurücksetzen. Das Testgespräch ist an die aktuelle Version und das gewählte Modellprofil gebunden. Es läuft nach einer Stunde ab. Es erscheint weder in der normalen Chatliste noch im persönlichen Export.
4. Überprüfe Texte und Einstellungen auf vertrauliche Informationen. Nach einem erfolgreichen Test kannst du die aktuelle Version **veröffentlichen**. Dafür brauchst du das Recht zum Teilen. Eine Veröffentlichung legt eine geprüfte Version an. Sie gibt noch keiner weiteren Person Zugriff.
5. Über **Teilen** wählst du ein Konto oder eine Gruppe aus. Die Berechtigung **Verwenden** erlaubt den Einsatz im Chat. Jedes Konto benötigt zusätzlich eigene Rechte an den eingesetzten Modellen, Verbindungen, Dateien und Werkzeugen. Fehlende Berechtigungen erscheinen vor der Verwendung.
6. Mit **Zurücknehmen** widerrufst du sämtliche Freigaben dieser Definition. Inhaltliche Änderungen und die Wiederherstellung älterer Versionen erzeugen wieder einen privaten Entwurf. Für eine neue Veröffentlichung ist ein neuer Test erforderlich.

[Desktop-Editor](screens/desktop/assistant.png) · [Mobiler Test](screens/mobile/assistant.png)

## Sicherheit und Grenzen

Nur die Eigentümerin oder der Eigentümer verwaltet die Definition, frühere Versionen und das Testgespräch. Die Versionsübersicht und **Wiederherstellen** nutzen dieselbe Historie wie der übrige Arbeitsbereich. Eine Kopie erhält eine neue Identität und übernimmt keine Freigaben oder Testnachrichten.

Freigegebene Definitionen enthalten keine Verbindungsgeheimnisse und keine Testverweise. Bei persönlichen Werkzeugzugängen muss jedes Konto die eigene Anmeldung verbinden. Die Prüfung bekannter Schlüsselmuster ist eine zusätzliche Vorsichtsmaßnahme. Entferne vertrauliche Informationen auch aus Freitext, Dateinamen und Anweisungen. Eine persönliche Modellverbindung lässt sich privat testen. Für die Veröffentlichung muss ein gemeinsam verwalteter Zugang gewählt werden.

Die Werkzeugliste beschreibt freigegebene Fähigkeiten und prüft Version, Rechte und Dienstzugang. Werkzeuge startest du ausdrücklich im Bereich **Werkzeuge**. Ein Test führt keine automatische Aktion aus. Das interne Verzeichnis umfasst Assistenten und Vorlagen. Beliebige Programmpakete lassen sich dort nicht hochladen.

## Vorlagen verwenden

Unter **Entdecken → Vorlagen** erstellst du wiederverwendbare Texte. Referenzdateien können fest hinterlegt oder über ein Eingabefeld ausgewählt werden. Im Chat führt **/** ebenfalls zur Bibliothek.

| Platzhalter | Eingabe |
| --- | --- |
| `{{Thema}}` | Kurzer Text |
| `{{Notizen:multiline}}` | Mehrzeiliger Text |
| `{{Betrag:number}}` | Zahl mit möglichen Nachkommastellen |
| `{{Datum:date}}` | Datum |
| `{{Zeitraum:period}}` | Beginn und Ende in chronologischer Reihenfolge |
| `{{Quelle:file}}` | Berechtigte Datei mit Versionsbezug |
| `{{Schwerpunkt:choice|Zeit|Kosten}}` | Auswahl aus vorgegebenen Werten |

Ein Platzhalter darf sich wiederholen. Sein Wert wird einmal erfasst und unverändert eingesetzt. Der Lernmodus ergänzt Rückfragen, abgestufte Hilfen und eine Übung. Für Schreibaufträge lassen sich Ton, Zielgruppe, Länge und Korrekturen vorgeben. Die Vorschau zeigt den resultierenden Nachrichtentext.

**Einsetzen** ersetzt den Eingabetext im Chat und hängt die geprüften Dateiversionen an. Du kannst die Nachricht vor dem Senden bearbeiten. Mit Aufgabenrecht lässt sich aus einem normalen privaten Chat eine Vorlage mit höchstens einer Quelle als Aufgabe vorbereiten. Zeitplan und Bestätigung folgen im Aufgabendialog.

[Vorlage mit Zeitraum und Quelldatei](screens/desktop/template.png)

## Reproduzierbare Tests

```powershell
uv run python -m pytest -q tests/test_assistants.py
npx.cmd vitest run web/templateFields.test.ts
npx.cmd playwright test --config tests/media/playwright.config.ts assistants.spec.ts
```

Die Tests verwenden synthetische Konten und lokale Protokolldoubles. Sie prüfen insbesondere getrennte Testverläufe, fehlende Modell-, Datei- und Werkzeugrechte, persönliche Werkzeugzugänge, Gruppenfreigabe, Rücknahme, Versionswiederherstellung und die Übernahme eines Vorlagenentwurfs auf dem Desktop. Der Test- und Veröffentlichungsablauf läuft zusätzlich in einem mobilen Browserfenster.
