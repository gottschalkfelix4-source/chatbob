# T27 · Upgrade, Rückfall und Wiederherstellung

**Prüfstand 28. Dezember 2026** · Der neue Server migrierte zwei getrennte Ausgangsbestände von Schema 1 und 2 auf Schema 3. Beide alten Server wiesen die aktualisierte Datenbank ab. Auf dem separat gesicherten alten Stand gelang jeweils der Rückfall und anschließend das erneute Upgrade. Alle acht Wiederherstellungen bewahrten die geprüften Sperren und Löschentscheidungen. Die bereits bearbeitete Fälligkeit wurde je Instanz genau einmal zugestellt.

## Aufbau

| Ausgangsstand | Lokale Linux-Referenz für AMD64 | Lokale Image-ID |
|---|---|---|
| 0.1.1 · Schema 1 | `chatbob-web:rollback-0.1.1` | `sha256:98e7fcb72e6b44d9baa56231189dc00e9a710c6038491e58823d2763e58d9ed4` |
| 0.1.2 · Schema 2 | `chatbob-web:release-0.1.2` | `sha256:e4a91956197609b44cf401276732b5f88bc79aa9d404dfcf57285a10521b3dd8` |

Der [Prüftreiber](../tests/ops_upgrade.py) startet je Referenz einen eigenen Wegwerfcontainer anhand der lokalen Image-ID. Er übergibt den neuen Serverquelltext, das Schema und das [Testszenario](../tests/ops_upgrade_scenario.py) über die Standardeingabe. Alter und neuer Code laufen in getrennten Python-Prozessen auf derselben Laufzeit mit SQLite 3.46.1. Die Anwendung startet im ASGI-Testclient. Der Container läuft als Benutzer 10001, mit schreibgeschütztem Root-Dateisystem und einem flüchtigen Arbeitsverzeichnis. Netzwerk, veröffentlichte Ports, Hostverzeichnisse und Bestandsvolumes bleiben ausgeschlossen.

Die beiden Ausgangsinstanzen verwenden ausschließlich synthetische Kennwörter, Konten, Texte, Dateien und Schlüssel. Jede umfasst einen Administrator, zwei normale Konten, ein privates Gespräch, zwei prüfbare XLSX-Stände, eine zweite Datei, eine Freigabe, drei persönliche Präferenzen und eine wiederkehrende Aufgabe. Die jeweilige alte Programmversion erstellt Inhaltsarchiv, Rechtearchiv und getrenntes Tresorarchiv.

## Beobachtungen

| Schritt | Geprüftes Ergebnis |
|---|---|
| Alte Version starten und sichern | Anmeldung, Dateiversionen, Chat, Freigabe, Gedächtnis und aktiver Zeitplan funktionierten vor der Sicherung. |
| Neuen Server zweimal starten | Schema 3 war nach beiden Starts nutzbar. Profil, Zugriff, Originaltexte, Termine und Prüfsummen beider XLSX-Stände blieben erhalten. Der neue Status erkannte die automatische Aufnahme und den lokalen Ursprung der Erinnerungen. |
| Altes Programm auf den aktualisierten Bestand richten | Sowohl Programmstart als auch Wartungsprüfung wurden abgewiesen. Der Hash der Datenbankdatei blieb gleich. |
| Vor Wiederöffnung zurückkehren | Der vorher gesicherte Satz wurde in ein getrenntes Ziel eingespielt. Das alte Programm startete dort mit pausierten Zeitplänen. Das erneute Upgrade dieses Rückfallstands gelang. Die Eingangsarchive blieben bytegleich. |
| Neue Funktionen verwenden | Ein Projekt mit Gruppenchat, ein Beitrag eines zweiten Kontos, zwei Notizrevisionen und eine Ereignisquelle wurden angelegt. Der neue Server erstellte ein weiteres Inhaltsarchiv. |
| Entscheidungen nach der Sicherung | Beide Freigaben wurden widerrufen, eine Datei gelöscht, eine Präferenz vergessen und eine andere pausiert. Zwei Prüfungen desselben Termins ergaben eine interne Zustellung. Ein neuer verschlüsselter Rechtestand wurde angelegt. |
| Sicherungen prüfen | Für jedes alte und neue Inhaltsarchiv gelang die Offline-Probe mit aktuellen Rechten und gesondertem Tresorarchiv. Ein älterer Rechtestand für Schema-3-Inhalte wurde abgewiesen, bevor ein Ziel entstand. |
| Wiederhergestellte Instanz kontrollieren | Sitzungen, Tickets, vorbereitete Aktionen, Kanalbindungen, Versandaufträge, eingehende Ereignisquellen und ihr Verlauf fehlten. Die Suchindizes wurden unter den aktuellen Rechten neu aufgebaut. |

| Ausgangsprogramm | Inhaltsarchiv | Aktuelle Datenbank mit Schema 3 | Rechtearchiv mit Schema 3 und getrennte Schlüsselkopie |
|---|---|---|---|
| 0.1.1 | Schema 1 | Bestanden | Bestanden |
| 0.1.1 | Schema 3 | Bestanden | Bestanden |
| 0.1.2 | Schema 2 | Bestanden | Bestanden |
| 0.1.2 | Schema 3 | Bestanden | Bestanden |

In allen acht Zielverzeichnissen stimmten die Prüfsummen beider XLSX-Fassungen. Die entfernte Datei und der Zugriff des früheren Empfängers ergaben HTTP 404. Der private Chat blieb für sein eigenes Konto lesbar. Die vergessene Präferenz fehlte. Die pausierte Angabe gelangte in keinen Modellkontext, die lokale Angabe ausschließlich in den lokal geplanten Kontext. Nach zwei erneuten Terminprüfungen bestand je Fälligkeit weiterhin genau ein Lauf. Offline blieben die Termine angehalten. Beim Abgleich mit der aktuellen Datenbank behielt die interne Aufgabe ihren aktiven Zustand.

Die Inhaltsarchive mit Schema 3 lieferten zusätzlich den Gruppenbeitrag und beide Notizfassungen zurück. Das frühere Mitglied blieb ausgeschlossen. Die beiden älteren Archivgenerationen enthalten noch keinen Gruppenraum. Der Rechtestand fügt keine später entstandenen Inhalte hinzu.

Die [zusätzlichen Regressionstests](../tests/test_ops_restore.py) decken neuere Schemata, fehlende Datenschutz- und Verlaufstabellen sowie eine fehlgeschlagene Migration bei falschem Tresorschlüssel ab. Der simulierte Migrationsfehler ließ Schema 1 und die vorhandene Erinnerung unverändert. Mit passendem Schlüssel gelang der nächste Start. Die [Gruppentests](../tests/test_team.py) prüfen auch, dass eine Kontolöschung den früheren Notizautor bei der Wiederherstellung anonym hält.

## Wiederholen

Beide Referenzimages müssen bereits lokal vorliegen. Für abweichende Namen oder eine einzelne Prüfung lässt sich `--image` einmal oder mehrfach angeben. Der Prüftreiber verwendet `--pull=never`.

```sh
uv run --frozen python -m tests.ops_upgrade
uv run --frozen pytest -q tests/test_ops_restore.py tests/test_memory_privacy.py tests/test_team.py
```

Jede gelungene Containerprobe endet mit `T27 OK`. Die Testbibliothek in den Referenzimages meldete einen Hinweis zur künftigen Ablösung der bisherigen HTTP-Testbibliothek. Die geprüften Anfragen liefen vollständig durch.

## Bedeutung für den Betrieb

Die alten Server kennen die neuen Zugriffsregeln für Gruppenräume und die Tabellen für Projektnotizen und Ereignisquellen noch nicht. **Die Schemaversion niemals von Hand zurücksetzen.** Für einen Rückfall ist ein gesonderter kompatibler Stand aus dem Wartungsfenster erforderlich. Sobald neuere Sperren, Löschentscheidungen oder Zustellungen vorliegen, muss deren aktueller Stand berücksichtigt werden. Ein älterer Sicherungssatz allein kann spätere Änderungen nicht kennen. Die [Betriebsanleitung](OPERATIONS.md) beschreibt beide Wege.

Der Lauf belegt die Kompatibilität der Serverfassungen auf der gemeinsamen Laufzeit der jeweiligen Referenz. Ein Abgleich mit einer Registry, ein echter Unraid-Host und die Zustellung an externe Dienste waren nicht Teil der Prüfung.
