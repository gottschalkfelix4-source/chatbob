# T27 · Upgrade, Rückfall und Wiederherstellung

**Ergebnis vom 28. Dezember 2026** · Der Wechsel von Chatbob 0.1.1 auf Schema 2, die isolierte Rückkehr zu einer separat gesicherten 0.1.1-Instanz und die anschließende erneute Migration gelangen. Alle vier geprüften Wiederherstellungen hielten die aktuellen Sperren und Löschentscheidungen ein. Eine bereits verarbeitete Fälligkeit wurde kein zweites Mal zugestellt.

## Aufbau

Als Referenz diente das lokal vorhandene Linux-Image für AMD64 mit dem Namen `chatbob-web:rollback-0.1.1` und der lokalen Image-ID `sha256:98e7fcb72e6b44d9baa56231189dc00e9a710c6038491e58823d2763e58d9ed4`. Die Kennung bezieht sich auf das lokale Image. Die Prüfung führte weder einen Download noch einen Abgleich mit einer Registry durch.

Die bisherige Serveranwendung im Image und die aktuelle Serverfassung aus dem Arbeitsverzeichnis liefen in getrennten Python-Prozessen, jeweils mit Python 3.12.16 und SQLite 3.46.1. Der [Prüftreiber](../tests/ops_upgrade.py) übergibt den aktuellen Serverquelltext, das Schema und das [Testszenario](../tests/ops_upgrade_scenario.py) über die Standardeingabe. Der Container hat ein schreibgeschütztes Root-Dateisystem, ein flüchtiges Arbeitsverzeichnis, keine eingebundenen Hostverzeichnisse oder Bestandsvolumes und kein Netz. Die App startet innerhalb des ASGI-Testclients. Es werden weder Ports veröffentlicht noch echte Nachrichten an Dritte verschickt.

Die Ausgangsinstanz enthält einen Administrator und zwei normale Testkonten, ein privates Gespräch, zwei prüfbare XLSX-Stände, eine zweite Datei, eine Freigabe, drei persönliche Präferenzen und eine wiederkehrende Aufgabe. Alle Kennwörter, Konten, Texte, Dateien und Schlüssel entstehen im Test. Datenarchiv, Rechtearchiv und getrenntes Tresorarchiv werden im alten Programm erstellt.

## Beobachtungen

| Schritt | Beobachtung |
|---|---|
| Alte Version starten und sichern | Schema 1 war nutzbar. Anmeldung, Freigabe, Dateiversionen, Chat, Gedächtnis und aktiver Zeitplan wurden vor der Sicherung geprüft. |
| Neuen Server starten, Migration wiederholen | Schema 2 wurde angelegt. Profil, Zugriff, Originaltexte, Termine und die Prüfsummen beider XLSX-Stände stimmten weiterhin. Der neue Status erkannte die automatische Aufnahme und den lokalen Ursprung. |
| Alten Server auf dem aktualisierten Stand starten | Start und Wartungsprüfung von 0.1.1 wurden abgewiesen. Der Hash der Datenbankdatei blieb gleich. |
| Mit dem vorher gesicherten Satz zurückkehren | Vor weiteren Nutzeränderungen wurde der alte Satz in ein neues, getrenntes Ziel eingespielt. Die alte Version startete dort. Offline blieben Zeitpläne pausiert. Das erneute Upgrade dieses Rückfallstands gelang. Die drei Eingangsarchive blieben bytegleich. |
| Neue Entscheidungen festhalten | Im aktualisierten Hauptbestand wurden eine Datei entfernt, eine Freigabe widerrufen, eine Präferenz vergessen, eine andere pausiert und die erste Aufgabenfälligkeit verarbeitet. Zwei unmittelbar aufeinanderfolgende Prüfungen ergaben genau eine interne Zustellung. Ein neuer verschlüsselter Rechtestand wurde angelegt. |
| Restore prüfen | Beide Inhaltsarchive bestanden die Offline-Probe mit aktuellem Rechtestand und gesondertem Tresorarchiv. Ein Schema-1-Rechtestand für Schema-2-Inhalte wurde abgewiesen, ohne ein Ziel anzulegen. |
| Nachkontrolle | Keine alten Sitzungen, Tickets, vorbereiteten Aktionen, Gerätebindungen oder wartenden Zustellungen. Nach erneuter Anmeldung und zweimaliger Indexierung griffen die aktuellen Rechte und Datenschutzentscheidungen weiterhin. |

| Datenarchiv | Quelle der Rechte und Löschungen | Ergebnis |
|---|---|---|
| Schema 1 | Aktuelle Datenbank mit Schema 2 | Bestanden |
| Schema 2 | Aktuelle Datenbank mit Schema 2 | Bestanden |
| Schema 1 | Ausgelagertes Rechtearchiv mit Schema 2 und getrennter Schlüsselkopie | Bestanden |
| Schema 2 | Ausgelagertes Rechtearchiv mit Schema 2 und getrennter Schlüsselkopie | Bestanden |

In allen vier Zielen blieben beide XLSX-Versionen bytegleich. Die entfernte Datei und der Zugriff des früheren Empfängers ergaben HTTP 404. Der private Chat blieb für sein eigenes Konto lesbar. Die vergessene Präferenz fehlte. Die pausierte Angabe gelangte in keinen Modellkontext, die lokale Angabe ausschließlich in den lokal geplanten Kontext. Der frühere Ausführungszeitpunkt hatte auch nach zwei erneuten Prüfungen genau einen Lauf. Offline blieben die Termine angehalten. Bei Verwendung der aktuellen Datenbank behielt die interne Aufgabe ihren aktiven Zustand.

Die [zusätzlichen Regressionstests](../tests/test_ops_restore.py) decken die Ablehnung eines neueren Schemas, fehlende Datenschutzstatusdaten und eine fehlgeschlagene Migration bei falschem Tresorschlüssel ab. Der simulierte Migrationsfehler ließ Schema 1 und die vorhandene Erinnerung unverändert. Mit passendem Schlüssel gelang der nächste Start.

## Wiederholen

Voraussetzung ist ein bereits lokal vorhandenes, vertrauenswürdiges 0.1.1-Web-Image. Für ein anders benanntes lokales Image kann `--image` mit dessen vollständiger Kennung angegeben werden. Der Prüftreiber verwendet `--pull=never` und startet ausschließlich einen Wegwerfcontainer.

```sh
uv run --frozen python -m tests.ops_upgrade
uv run --frozen pytest -q tests/test_ops_restore.py tests/test_memory_privacy.py
```

Bei Erfolg endet die Containerprobe mit `T27 OK`. Die Testbibliothek im Referenzimage meldete einen Hinweis zur künftigen Ablösung der bisherigen HTTP-Testbibliothek. Die geprüften Anfragen liefen vollständig durch.

## Bedeutung für den Betrieb

Version 0.1.1 kennt die neuen lokalen und pausierten Gedächtniseinträge noch nicht. Deshalb sperrt Schema 2 die direkte Rückkehr mit der früheren Programmversion. **Die Schemaversion niemals von Hand zurücksetzen.** Für einen Rückfall ist ein gesonderter, kompatibler Stand aus dem Wartungsfenster erforderlich. Sobald neuere Sperren, Löschentscheidungen oder Zustellungen vorliegen, muss deren aktueller Stand berücksichtigt werden. Ein älterer Sicherungssatz allein kann spätere Änderungen nicht kennen. Die [Betriebsanleitung](OPERATIONS.md) beschreibt beide Wege.

Der Lauf belegt die Kompatibilität der Serverfassungen auf der genannten gemeinsamen Laufzeit. Ein neuer Registry-Download, der Betrieb auf einem echten Unraid-Host und die Zustellung an externe Dienste waren nicht Teil der Prüfung.
