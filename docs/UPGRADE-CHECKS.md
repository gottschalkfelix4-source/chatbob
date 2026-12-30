# T27 · Upgrade, Rückfall und Wiederherstellung

## Von 0.8.1 auf 0.9.0 am 30. Dezember 2026

**T27 im lokalen Linux-Container bestanden.** Der [Prüftreiber](../tests/ops_upgrade.py) lud die Serverquellen aus dem Release-Commit `e972dea87c41929d6e120668de68a1f9b9c6556b`. Das lokal gebaute Web-Image `sha256:73d0573df13632509bf3d0db78cbd6d1756d147d323a1181e7b0ad741d434dee` meldete 0.9.0. Beide Stände verwendeten Schema 3. Die lokale Image-ID unterscheidet sich durch die Build-Metadaten vom später in GitHub Actions erzeugten Image. Der optionale Browser benötigt kein Datenbank-Upgrade.

1. Der Ausgangsstand legte zwei Benutzer, ein Administrationskonto, zwei Excel-Versionen, eine Freigabe, einen Chat, drei Erinnerungen, eine wiederkehrende Aufgabe und drei Sicherungen an.
2. Der Kandidat übernahm diese Daten und startete ein zweites Mal. Datei, Rechte, Profil, Quelle und Aufgabe blieben intakt. Beim Rückfall auf die getrennte Kopie vor dem Upgrade konnte 0.8.1 beide Excel-Versionen lesen. Die Zustellung blieb dort angehalten.
3. Die aktuelle Sperr- und Löschrichtlinie galt in allen vier Kombinationen aus alter und neuer Sicherung sowie laufender und offline neu aufgebauter Instanz. Gelöschte Inhalte kehrten nicht zurück. Der Test fand keine doppelten Zustellungen. Nur die jeweiligen Besitzer sahen ihre getrennten EUR- und USD-Buchungen.

Der Lauf verwendete SQLite 3.46.1 in einem Container ohne Netzwerkzugriff oder eingehängte Hostverzeichnisse. Der Starlette-Testclient gab eine Abkündigungswarnung für den bisherigen HTTP-Testadapter aus. Die Versionsprobe benötigt die lokale Git-Historie und das gebaute Vorschau-Image.

```powershell
uv run --frozen python -m tests.ops_upgrade --source-commit e972dea87c41929d6e120668de68a1f9b9c6556b --candidate-image chatbob-vorschau-web:local
uv run --frozen pytest -q tests/test_ops_restore.py tests/test_task_selection.py
```

### Dateiverweise nach wiederholter Rücksicherung

Die [ergänzenden Tests](../tests/test_ops_restore.py) erzeugten nach einem Rückfall zwei verschiedene v2 derselben Datei. Ein alter Aufgabenlauf konnte dadurch eine fremde Preisänderung unter derselben Versionsnummer öffnen. Bei der Wiederherstellung prüft Chatbob nun Datei-ID, Versionsnummer, Erstellungszeit und Prüfsumme gemeinsam. Der verschlüsselte Richtlinienstand enthält dafür nur die benötigten Versionsnachweise. Der Test prüft auch den Fall einer älteren Richtlinie ohne diese Nachweise. Ungültige Links verschwinden und eine Überwachung ohne nachweisbaren Vergleichsstand pausiert. Das laufende Datenbankschema behält keine zusätzliche Nachweistabelle.

Der [Betriebstest](OPERATIONS-TESTS.md) prüft den Gegenfall mit vollständig übereinstimmenden Nachweisen. Die Überwachung kann fortfahren und liefert für eine Änderung genau einen Hinweis.

## Linux-Probe von 0.7.1 auf 0.8.0 am 29. Dezember 2026

**T27 bei der Versionsabnahme bestanden.** Der [Prüftreiber](../tests/ops_upgrade.py) lud die Serverquellen von 0.7.1 aus dem lokalen Release-Commit `b249f1f96391aef0210906fc94b8cad0ba2cdee6` und die von 0.8.0 aus dem Arbeitsbaum. Beide Fassungen meldeten beim Start die erwartete Version und verwendeten Schema 3. Der Abnahmelauf nach der letzten Streaming-Korrektur dauerte 44,74 Sekunden bei höchstens einer CPU und 1 GiB Arbeitsspeicher. Er umfasste auch die Änderungen an den Tabellenberechnungen und der Anbieterdiagnose. Der Nachweis gilt für die Serverquellen auf derselben Linux-Laufzeit. Ein später veröffentlichtes Image ist gesondert zu prüfen.

| Prüfobjekt | Kennung |
|---|---|
| 0.8.0 zur Abnahme, SHA-256 über Pfade und Inhalte der 103 Serverdateien | `438ae98c89ac3513f13622c2b421a5fd7e49c95964144e246ee691a63e1a440b` |
| Lokale Testlaufzeit für Linux AMD64 mit Python 3.12.16 und SQLite 3.46.1 | `sha256:1da083ff77c1f9160ea1f6e12e831a7ea43203c0c52b79c1144195dbd3ae8162` |

Der [Ablauf](../tests/ops_upgrade_runner.py) startete jeden Schritt in einem getrennten Prozess. Der Container erhielt ausschließlich synthetische Testdaten in einem flüchtigen Arbeitsverzeichnis. Netzwerk, Hostverzeichnisse und Bestandsvolumes waren ausgeschlossen. Alle 25 direkten Python-Abhängigkeiten waren vorhanden. Die Versionen der 63 installierten Laufzeitpakete stimmten mit [uv.lock](../uv.lock) überein. Starlette meldete beim T27-Testclient eine Warnung zum auslaufenden `httpx`-Adapter. Der reguläre Pytest-Lauf verwendete zusätzlich das Entwicklungspaket `httpx2`.

- **Upgrade und Rückweg.** Nach wiederholtem Start blieben die Prüfsummen beider XLSX-Versionen, die Dateifreigabe, der private Verlauf, das Profil und die wiederkehrende Aufgabe erhalten. Der Rückweg startete 0.7.1 auf einer getrennt wiederhergestellten Sicherung von vor dem Upgrade. Die Zustellung blieb dort pausiert. Das erneute Upgrade auf 0.8.0 gelang. Ein Wechsel zu 0.7.1 auf dem bereits fortgeschriebenen Datenbestand wurde nicht erprobt.
- **Vier Wiederherstellungen.** Das alte und das neue Inhaltsarchiv wurden jeweils mit dem aktuellen Rechtestand der laufenden Testinstanz sowie mit getrenntem Rechte- und Tresorarchiv wiederhergestellt. Das neue Inhaltsarchiv mit dem veralteten Rechtestand wurde abgewiesen. Zurückgezogene Rechte, gelöschte Dateien und vergessene Erinnerungen blieben nach allen vier Wiederherstellungen gesperrt. Beide Fassungen der Teamnotiz und der Gruppenbeitrag waren nur im jüngeren Archiv und nur für das berechtigte Konto verfügbar.
- **Abrechnung und Aufgaben.** Die gemessenen 0,18 EUR und die geschätzten 0,12 USD blieben getrennt und nur für das zugehörige Konto sichtbar. Sitzungen, Tickets, letzte Dateiaufrufe, externe Zustellkanäle und ausstehende Zustellversuche waren leer. Zwei weitere Prüfungen derselben Fälligkeit erzeugten weder einen zweiten Lauf noch eine zusätzliche Benachrichtigung.

**Reguläre Python-Tests unter Linux.** Nach der Streaming-Korrektur fanden Windows und Linux dieselben 1.171 Testfälle. Auf dem oben genannten Abnahmestand bestanden 1.158 Tests in 377,52 Sekunden ohne Fehler. Der neue T07-Fall prüfte die Sichtbarkeit ausstehender Textteile während einer Antwortpause und deren Erhalt nach dem Stoppen. Die 13 ausgelassenen Tests erfordern eine gesonderte Freigabe oder Umgebung. Elf davon nutzen einen externen Anbieter, je einer den OCR-Container und den lokalen Sprachdienst.

Der Linux-Testcontainer lief mit maximal zwei CPUs und 2 GiB Arbeitsspeicher. T27 und die Python-Suite liefen nacheinander unter denselben Isolationsbedingungen. Vor und nach der Suite stimmte die Prüfsumme der Serverquellen mit dem T27-Stand überein.

<details>
<summary>Frühere 0.8.0-Proben und Korrekturen</summary>

| Stand des Servers | T27 bestanden in | SHA-256 über Pfade und Inhalte |
|---|---:|---|
| Erste Vorprobe | 42,81 s | `2aee9aa7c99e807a7bb441c3dd2d1f48468ccdd92c9df5f80eac12f025d9397c` |
| Nach den Korrekturen an Recherche und Dokumenten | 39,94 s | `87f3bee12fd28f96e1070c7db5de8a2304d0c5d04547e9a884b76357bf8206b7` |
| Vor der letzten Streaming-Korrektur | 43,25 s | `b43729c019856f3cf74a7b6a0d67067b163787d04c13c0833d5a3befbf2cd200` |

Windows und Linux ermittelten zunächst dieselben 1.124 Testfälle. Auf dem ersten Stand bestanden 1.110 Fälle in 367,84 Sekunden. 13 optionale Tests blieben aus. Ein Word-Test scheiterte mit HTTP 409, weil das Anhängen eines Absatzes irrtümlich die Prüfung für Excel-Zeilen auslöste.

Nach der Trennung der Excel-Operation `appendRow` vom Word-Befehl `append` und der Ergänzung dreier Fälle für unvollständige Quellen fanden beide Plattformen dieselben 1.127 Testfälle. Der lokale Linux-Nachtest beschränkte sich auf `test_research_evidence.py`, `test_word_content.py`, `test_calculated_books.py` und `test_review.py`. Alle 90 Fälle bestanden in 17,67 Sekunden, darunter der zuvor betroffene Word-Fall.

Im anschließenden vollständigen Linux-Lauf vor der letzten Streaming-Korrektur bestanden 1.157 der 1.170 Tests in 371,19 Sekunden. Die 13 übrigen Tests waren optional.

</details>

Für eine Wiederholung im isolierten Linux-Projektverzeichnis müssen der vollständige Commit und die Abhängigkeiten lokal vorliegen. Der erste Befehl prüft die Quellstände. Mit einem bereits lokal vorhandenen Ziel-Image kann anschließend der zweite Befehl dessen eigenen Server und dessen Laufzeit prüfen.

~~~sh
uv run --offline --frozen python -B -m tests.ops_upgrade --source-commit b249f1f96391aef0210906fc94b8cad0ba2cdee6
uv run --offline --frozen python -B -m tests.ops_upgrade --source-commit b249f1f96391aef0210906fc94b8cad0ba2cdee6 --candidate-image "${CHATBOB_IMAGE:?Lokales Ziel-Image angeben}"
~~~

## Linux-Probe von 0.6.1 auf 0.7.0 am 29. Dezember 2026

**Beide Läufe endeten mit `T27 OK`.** Der [Prüftreiber](../tests/ops_upgrade.py) lud die Serverquellen von 0.6.1 aus dem lokalen Release-Commit `78ec5e548d5a49011c90d939cdf7d8161c7e143f`. Als Ziel dienten nacheinander die beiden lokal gebauten Linux-Images für AMD64. Nach Aktualisierung der Oberfläche durchlief RC2 alle Schritte erneut. Der Server meldete jeweils vor dem Upgrade 0.6.1 und danach 0.7.0. Beide Fassungen liefen in getrennten Prozessen mit Python 3.12.16 und SQLite 3.46.1 aus dem jeweiligen Ziel-Image. Für den älteren Stand prüft das Verfahren die Kompatibilität der Serverquellen auf der neuen Laufzeit.

| Prüfobjekt | Kennung |
|---|---|
| Lokales App-Image 0.7.0 RC1 | `sha256:4acc4608b8158a95ef3eea5a6aab31ad787e684313dff14ec80bbdfe79a74048` |
| Lokales App-Image 0.7.0 RC2 | `sha256:1b003cd055c2fd8b5d7bdb73e08f7b1a64f8d3448ef5603460b640759d7c68f3` |
| Pfade und Inhalte der Serverquellen beider Images, SHA-256 nach dem Verfahren des Prüftreibers | `e9166600704c06b4f03ac6089bfec8536ea9c4181ad925e8aaac0c0e35ce100c` |

Jeder Lauf verwendete nur synthetische Daten in einem eigenen flüchtigen Arbeitsverzeichnis. Die Container hatten keine Netzwerkverbindung, keine Hostverzeichnisse und keine Bestandsvolumes. Die lokalen Image-IDs beschreiben die geprüften Builds. Ein separat veröffentlichtes Image kann eine andere Kennung haben. Die folgenden Beobachtungen gelten für jeden der beiden Läufe.

- **Upgrade und Rückweg.** Nach zwei Starts unter 0.7.0 stimmten Profil, privater Verlauf, Dateifreigabe und beide XLSX-Prüfsummen. Beide Versionen verwenden Schema 3. Für den Rückfall startete 0.6.1 ausschließlich auf einem getrennt wiederhergestellten Stand von vor der Umstellung. Die Aufgabe war pausiert. Das erneute Upgrade dieses Stands gelang. Ein Wechsel zu 0.6.1 auf der bereits weitergeschriebenen Datenbank wurde bewusst ausgelassen.
- **Vier Wiederherstellungen.** Je ein älteres und ein neueres Inhaltsarchiv wurden mit dem aktuellen Rechtestand sowohl aus einer laufenden Testinstanz als auch mit getrenntem Rechte- und Tresorarchiv wiederhergestellt. Das neuere Inhaltsarchiv mit dem veralteten Rechtestand lehnte die Anwendung ab. Zurückgezogene Rechte, gelöschte Dateien und vergessene Erinnerungen blieben gesperrt. Die neueren Archive bewahrten beide Revisionen der Teamnotiz und den Beitrag für das berechtigte Konto.
- **Kontentrennung und Zustellung.** Nach jeder Wiederherstellung sah nur das zugehörige Konto die frühere Buchung von 0,18 EUR und die später erfasste Schätzung von 0,12 USD. Sitzungen, Tickets, letzte Dateiaufrufe, externe Zustellkanäle und ausstehende Zustellversuche waren leer. Zwei weitere Prüfungen derselben Fälligkeit erzeugten weder einen zweiten Lauf noch eine zusätzliche Benachrichtigung.

Zum Wiederholen im Projektverzeichnis muss der obige Commit lokal vorliegen. `CHATBOB_IMAGE` auf die lokale Image-ID oder den lokalen Namen des gewünschten Ziel-Images setzen.

~~~sh
uv run --offline --frozen python -m tests.ops_upgrade --source-commit 78ec5e548d5a49011c90d939cdf7d8161c7e143f --candidate-image "${CHATBOB_IMAGE:?Lokales Ziel-Image angeben}"
~~~

**Abgleich mit RC4.** Die letzte Browserkorrektur stabilisiert die Markdown-Vorschau beim Schreiben und die Tastatursteuerung beim Schließen von Menüs. Das lokale RC4-Image `sha256:8c0eb278dd6c34558ec63630409a2ac1237544f447dc557b77625b24c22331f7` enthält dieselben 98 Serverdateien wie RC2. Der oben geprüfte Backend-Stand blieb erhalten. Alle 136 Dateien der Weboberfläche stimmten mit einem unabhängigen Vite-Build überein. Die [Gesamtprüfsumme der Webausgabe](OPERATIONS-TESTS.md#lokaler-release-kandidat-070) lautete `5b6671f9903539fe407bb57cd1a432c530ce27c2700fbd559db2a60dd47a432d`. Alle 351 Frontend-Tests bestanden. Für RC4 wurde T27 nicht erneut ausgeführt.

## Frühere Prüfungen

**Prüfstand 28. Dezember 2026** · Der neue Server migrierte zwei getrennte Ausgangsbestände von Schema 1 und 2 auf Schema 3. Beide alten Server wiesen die aktualisierte Datenbank ab. Auf dem separat gesicherten alten Stand gelang jeweils der Rückfall und anschließend das erneute Upgrade. Alle acht Wiederherstellungen bewahrten die geprüften Sperren und Löschentscheidungen. Die bereits bearbeitete Fälligkeit wurde je Instanz genau einmal zugestellt.

## Zusätzliche Probe mit 0.6.1 vom 29. Dezember 2026

Der lokale Quellstand von **0.6.1** am Commit `78ec5e548d5a49011c90d939cdf7d8161c7e143f` lief mit dem aktuellen Entwicklungsstand in getrennten Verzeichnissen und Python-Prozessen. Der erste Lauf verwendete Python 3.12.14 und SQLite 3.53.1 unter Windows. Er endete mit `T27 OK`. Die Prüfsumme über Pfade und Inhalte der aktuellen Serverquellen dieses Laufs lautete `44dc03f3736ae07f299355ab09877c63ac7c9aa04d1b21cfed3d4cc211c7814f`. Dieser Lauf belegt die Quellkompatibilität vor Erstellung des neuen Release-Images.

Beide Generationen verwenden Schema 3. Der ältere Server wurde ausschließlich mit dem gesonderten gesicherten Stand gestartet. Ein identischer SQLite-Schemawert garantiert keine Rückwärtskompatibilität der Rechteprüfung. Die jüngere Version lehnte den veralteten Rechtestand zum jüngeren Inhaltsarchiv anhand des Sicherungszeitpunkts ab. Vier unabhängige Wiederherstellungen mit aktuellem Rechtestand bewahrten die geprüften Zugriffs- und Vergessensentscheidungen, die beiden XLSX-Dateihashes und die einmalige Aufgabenzustellung. In jeder wiederhergestellten Instanz blieben die zuletzt geöffneten Dateien, Zustellkanäle und Zugangstickets leer. Zusätzlich bestanden 58 isolierte Prüfungen in 44,82 Sekunden.

**Verbrauch beim Rückspielen.** In einem zweiten Quelllauf mit der Server-Prüfsumme `c78516a7a6e1228960ad946d1894cdb0564029c327ea93e3409ae5eb36e67452` meldete die Boot-Antwort des Entwicklungsstands noch 0.6.1. Für ein synthetisches Konto gab es eine alte Buchung von 0,18 EUR mit der Währung aus der gespeicherten Antwort. Erst nach beiden Inhaltssicherungen kam ein neuer geschätzter Verbrauch von 0,12 USD hinzu. Alle vier Wiederherstellungen mit aktuellem Rechtestand zeigten beide Beträge getrennt beim richtigen Konto und keinen beim zweiten Nutzer. Der Rückweg über den getrennten früheren Stand enthielt nur den damaligen Euro-Betrag. Der Test erzeugt die Buchungsbelege direkt in der Testdatenbank und führt keine kostenpflichtige Aktion aus.

Zum Wiederholen muss der vollständige, vertrauenswürdige Release-Commit bereits lokal vorliegen. `--source-commit` übernimmt nur die Python- und SQL-Dateien unter `server/` aus einem lokalen Git-Archiv. Es werden keine Arbeitsdateien ausgecheckt. Der [innere Testtreiber](../tests/ops_upgrade_runner.py) startet jedes Testszenario mit separater Datenablage ohne Zugang der App zu bestehenden Konfigurationsvariablen.

```sh
uv run --offline --frozen python -m tests.ops_upgrade --source-commit 78ec5e548d5a49011c90d939cdf7d8161c7e143f
uv run --offline --frozen pytest -q tests/test_ops_restore.py tests/test_memory_privacy.py tests/test_team.py tests/test_account_revisions.py
```

Für den Test eines bereits lokal vorhandenen Ziel-Images dem ersten Befehl zusätzlich `--candidate-image IMAGE` anhängen und `IMAGE` durch den lokalen Namen oder die Image-ID ersetzen. Der Treiber löst den Namen in die lokale ID auf und verwendet den Anwendungsstand des Containers als Ziel. Beide Fassungen laufen dann mit seiner Python-Laufzeit. Der Container erhält weder Netzwerk noch Hostverzeichnisse oder bestehende Volumes.

## Aufbau der Ausgangstests mit Schema 1 und 2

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
